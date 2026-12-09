"use on demand";
"use among threads";
import { Buf, bytesOf16, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, lower } from "../../../rust/bytes.ts";
import { Ref, failureOf } from "../../../rust/core.ts";
import type { One } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, int, letters } from "dough";
import {
  Inset,
  InsetBlock,
  InsetInline,
  Margin,
  MarginBlock,
  MarginInline,
  Padding,
  PaddingBlock,
  PaddingInline,
  ScrollMargin,
  ScrollMarginBlock,
  ScrollMarginInline,
  ScrollPadding,
  ScrollPaddingBlock,
  ScrollPaddingInline,
  cssWideKeywordParse,
  cssWideKeywordToCss,
} from "../../ahead.ts";
import { sortedKeyIndex } from "../../bun-core/comptime-string-map.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownToCssPrinter } from "../../common/traits.ts";
import { type Parser, type ParserOptions, parserOptsCssModules, vendorPrefixToCss } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  alignContentEql,
  alignItemsEql,
  alignSelfEql,
  alphaValueParseWithOptions,
  alphaValueToCss,
  backfaceVisibilityEql,
  borderSideWidthDeepClone,
  boxAlignEql,
  boxDirectionEql,
  boxLinesEql,
  boxOrientEql,
  boxPackEql,
  boxSizingEql,
  boxSizingParseWithOptions,
  boxSizingToCss,
  colorSchemeParseWithOptions,
  colorSchemeToCss,
  cssColorDeepClone,
  cssColorParseWithOptions,
  directionEql,
  displayEql,
  displayParseWithOptions,
  displayToCss,
  f32DeepClone,
  f32Eql,
  f32ParseWithOptions,
  f32ToCss,
  flexDirectionEql,
  flexItemAlignEql,
  flexLinePackEql,
  flexPackEql,
  flexWrapEql,
  fontSizeDeepClone,
  fontSizeEql,
  fontStretchEql,
  fontStretchParseWithOptions,
  fontStretchToCss,
  fontStyleEql,
  fontStyleParseWithOptions,
  fontStyleToCss,
  fontVariantCapsEql,
  fontWeightEql,
  fontWeightParseWithOptions,
  fontWeightToCss,
  gapValueDeepClone,
  gapValueEql,
  genericsParseWithOptions,
  genericsToCss,
  i32DeepClone,
  i32Eql,
  i32ParseWithOptions,
  i32ToCss,
  imageDeepClone,
  imageEql,
  imageParseWithOptions,
  imageToCss,
  justifyContentEql,
  justifyContentParseWithOptions,
  justifyContentToCss,
  justifyItemsEql,
  justifyItemsParseWithOptions,
  justifyItemsToCss,
  justifySelfEql,
  justifySelfParseWithOptions,
  justifySelfToCss,
  lengthPercentageOrAutoDeepClone,
  lengthPercentageOrAutoEql,
  lineHeightDeepClone,
  lineHeightEql,
  lineHeightParseWithOptions,
  lineHeightToCss,
  lineStyleEql,
  maskBorderModeEql,
  maskTypeEql,
  maxSizeDeepClone,
  maxSizeEql,
  maxSizeParseWithOptions,
  maxSizeToCss,
  noneOrCustomIdentListParseWithOptions,
  noneOrCustomIdentListToCss,
  outlineStyleEql,
  overflowKeywordEql,
  positionEql,
  positionParseWithOptions,
  positionToCss,
  rotateParseWithOptions,
  rotateToCss,
  scaleParseWithOptions,
  scaleToCss,
  sizeDeepClone,
  sizeEql,
  sizeParseWithOptions,
  sizeToCss,
  smallListDeepClone_Animation1,
  smallListDeepClone_AnimationName12,
  smallListDeepClone_Background1,
  smallListDeepClone_BackgroundAttachment12,
  smallListDeepClone_BackgroundClip12,
  smallListDeepClone_BackgroundOrigin12,
  smallListDeepClone_BackgroundPosition12,
  smallListDeepClone_BackgroundRepeat12,
  smallListDeepClone_BackgroundSize12,
  smallListDeepClone_BoxShadow1,
  smallListDeepClone_EasingFunction12,
  smallListDeepClone_GeometryBox12,
  smallListDeepClone_Image12,
  smallListDeepClone_Mask1,
  smallListDeepClone_MaskClip12,
  smallListDeepClone_MaskComposite12,
  smallListDeepClone_MaskMode12,
  smallListDeepClone_PositionComponentHorizontalPositionKeyword12,
  smallListDeepClone_PositionComponentVerticalPositionKeyword12,
  smallListDeepClone_PropertiesPositionPosition12,
  smallListDeepClone_PropertyId12,
  smallListDeepClone_TextShadow12,
  smallListDeepClone_Time12,
  smallListDeepClone_Transition12,
  smallListDeepClone_WebKitMaskComposite12,
  smallListDeepClone_WebKitMaskSourceType12,
  smallListEql_Animation12,
  smallListEql_AnimationName12,
  smallListEql_Background12,
  smallListEql_BackgroundAttachment12,
  smallListEql_BackgroundClip12,
  smallListEql_BackgroundOrigin12,
  smallListEql_BackgroundPosition12,
  smallListEql_BackgroundRepeat12,
  smallListEql_BackgroundSize12,
  smallListEql_BoxShadow12,
  smallListEql_EasingFunction12,
  smallListEql_GeometryBox12,
  smallListEql_Image12,
  smallListEql_Mask12,
  smallListEql_MaskClip12,
  smallListEql_MaskComposite12,
  smallListEql_MaskMode12,
  smallListEql_PositionComponentHorizontalPositionKeyword12,
  smallListEql_PositionComponentVerticalPositionKeyword12,
  smallListEql_PropertiesPositionPosition12,
  smallListEql_PropertyId12,
  smallListEql_TextShadow12,
  smallListEql_Time12,
  smallListEql_Transition12,
  smallListEql_WebKitMaskComposite12,
  smallListEql_WebKitMaskSourceType12,
  smallListParseWithOptions_Animation12,
  smallListParseWithOptions_AnimationName12,
  smallListParseWithOptions_Background12,
  smallListParseWithOptions_BackgroundAttachment12,
  smallListParseWithOptions_BackgroundClip12,
  smallListParseWithOptions_BackgroundOrigin12,
  smallListParseWithOptions_BackgroundPosition12,
  smallListParseWithOptions_BackgroundRepeat12,
  smallListParseWithOptions_BackgroundSize12,
  smallListParseWithOptions_BoxShadow12,
  smallListParseWithOptions_EasingFunction12,
  smallListParseWithOptions_GeometryBox12,
  smallListParseWithOptions_Image12,
  smallListParseWithOptions_Mask12,
  smallListParseWithOptions_MaskClip12,
  smallListParseWithOptions_MaskComposite12,
  smallListParseWithOptions_MaskMode12,
  smallListParseWithOptions_PositionComponentHorizontalPositionKeyword12,
  smallListParseWithOptions_PositionComponentVerticalPositionKeyword12,
  smallListParseWithOptions_PropertiesPositionPosition12,
  smallListParseWithOptions_PropertyId12,
  smallListParseWithOptions_TextShadow12,
  smallListParseWithOptions_Time12,
  smallListParseWithOptions_Transition12,
  smallListParseWithOptions_WebKitMaskComposite12,
  smallListParseWithOptions_WebKitMaskSourceType12,
  smallListToCss_Animation12,
  smallListToCss_AnimationName12,
  smallListToCss_Background12,
  smallListToCss_BackgroundAttachment12,
  smallListToCss_BackgroundClip12,
  smallListToCss_BackgroundOrigin12,
  smallListToCss_BackgroundPosition12,
  smallListToCss_BackgroundRepeat12,
  smallListToCss_BackgroundSize12,
  smallListToCss_BoxShadow12,
  smallListToCss_EasingFunction12,
  smallListToCss_GeometryBox12,
  smallListToCss_Image12,
  smallListToCss_Mask12,
  smallListToCss_MaskClip12,
  smallListToCss_MaskComposite12,
  smallListToCss_MaskMode12,
  smallListToCss_PositionComponentHorizontalPositionKeyword12,
  smallListToCss_PositionComponentVerticalPositionKeyword12,
  smallListToCss_PropertiesPositionPosition12,
  smallListToCss_PropertyId12,
  smallListToCss_TextShadow12,
  smallListToCss_Time12,
  smallListToCss_Transition12,
  smallListToCss_WebKitMaskComposite12,
  smallListToCss_WebKitMaskSourceType12,
  textOverflowEql,
  transformBoxEql,
  transformStyleEql,
  translateDeepClone,
  translateParseWithOptions,
  translateToCss,
  vecDeepClone_FontFamily2,
  vecEql_FontFamily2,
  vecParseWithOptions,
  vecToCss,
  vendorPrefixEql,
  visibilityEql,
} from "../generics.ts";
import {
  Rect2,
  Size2D,
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_NONE,
  VENDOR_PREFIX_O,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
  rectDeepCloneDeepClone_BorderImageSideWidth,
  rectDeepCloneDeepClone_LengthOrNumber,
  rectEql_BorderImageSideWidth,
  rectEql_LengthOrNumber,
  rectToCssToCss_BorderImageSideWidth,
  rectToCssToCss_LengthOrNumber,
  vendorPrefixOrNone,
  vendorPrefixStripFrom,
} from "../index.ts";
import { VENDOR_PREFIX_FIELDS } from "../index-tables.ts";
import { Feature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import {
  type AlignContent,
  type AlignItems,
  type AlignSelf,
  Gap,
  type GapValue,
  type JustifyContent,
  type JustifyItems,
  type JustifySelf,
  PlaceContent,
  PlaceItems,
  PlaceSelf,
  alignContentParseWithOptions,
  alignContentToCssToCss,
  alignItemsParseWithOptions,
  alignItemsToCssToCss,
  alignSelfParseWithOptions,
  alignSelfToCssToCss,
  gapValueParseWithOptions,
  gapValueToCssToCss,
} from "./align.ts";
import { type Animation, type AnimationName, parseUnparsed } from "./animation.ts";
import type {
  Background,
  BackgroundAttachment,
  BackgroundClip,
  BackgroundOrigin,
  BackgroundPosition,
  BackgroundRepeat,
  BackgroundSize,
} from "./background.ts";
import {
  BorderBlockColor,
  BorderBlockStyle,
  BorderBlockWidth,
  BorderColor,
  BorderInlineColor,
  BorderInlineStyle,
  BorderInlineWidth,
  type BorderSideWidth,
  BorderStyle,
  BorderWidth,
  type GenericBorder,
  type LineStyle,
  borderSideWidthEql,
  borderSideWidthParseWithOptions,
  borderSideWidthToCssToCss,
  genericBorderEql_LineStyle0,
  genericBorderEql_LineStyle1,
  genericBorderEql_LineStyle10,
  genericBorderEql_LineStyle2,
  genericBorderEql_LineStyle3,
  genericBorderEql_LineStyle4,
  genericBorderEql_LineStyle5,
  genericBorderEql_LineStyle6,
  genericBorderEql_LineStyle7,
  genericBorderEql_LineStyle8,
  genericBorderEql_LineStyle9,
  genericBorderEql_OutlineStyle11,
  genericBorderParseWithOptions_LineStyle0,
  genericBorderParseWithOptions_LineStyle1,
  genericBorderParseWithOptions_LineStyle10,
  genericBorderParseWithOptions_LineStyle2,
  genericBorderParseWithOptions_LineStyle3,
  genericBorderParseWithOptions_LineStyle4,
  genericBorderParseWithOptions_LineStyle5,
  genericBorderParseWithOptions_LineStyle6,
  genericBorderParseWithOptions_LineStyle7,
  genericBorderParseWithOptions_LineStyle8,
  genericBorderParseWithOptions_LineStyle9,
  genericBorderParseWithOptions_OutlineStyle11,
  genericBorderToCssToCss_LineStyle0,
  genericBorderToCssToCss_LineStyle1,
  genericBorderToCssToCss_LineStyle10,
  genericBorderToCssToCss_LineStyle2,
  genericBorderToCssToCss_LineStyle3,
  genericBorderToCssToCss_LineStyle4,
  genericBorderToCssToCss_LineStyle5,
  genericBorderToCssToCss_LineStyle6,
  genericBorderToCssToCss_LineStyle7,
  genericBorderToCssToCss_LineStyle8,
  genericBorderToCssToCss_LineStyle9,
  genericBorderToCssToCss_OutlineStyle11,
  lineStyleParseWithOptions,
  lineStyleToCssToCss,
} from "./border.ts";
import { BorderImage, BorderImageRepeat, type BorderImageSideWidth, BorderImageSlice } from "./border-image.ts";
import { BorderRadius } from "./border-radius.ts";
import type { BoxShadow } from "./box-shadow.ts";
import type { Composes } from "./css-modules.ts";
import {
  CustomProperty,
  type CustomPropertyName,
  UnparsedProperty,
  customPropertyNameAsStr,
  customPropertyNameEql,
  customPropertyNameFromStr,
  customPropertyNameToCss,
} from "./custom.ts";
import { type Display, type Visibility, visibilityParseWithOptions, visibilityToCss } from "./display.ts";
import {
  type BoxAlign,
  type BoxDirection,
  type BoxLines,
  type BoxOrient,
  type BoxPack,
  Flex,
  type FlexDirection,
  FlexFlow,
  type FlexItemAlign,
  type FlexLinePack,
  type FlexPack,
  type FlexWrap,
  boxAlignParseWithOptions,
  boxAlignToCss,
  boxDirectionParseWithOptions,
  boxDirectionToCss,
  boxLinesParseWithOptions,
  boxLinesToCss,
  boxOrientParseWithOptions,
  boxOrientToCss,
  boxPackParseWithOptions,
  boxPackToCss,
  flexDirectionParseWithOptions,
  flexDirectionToCssToCss,
  flexItemAlignParseWithOptions,
  flexItemAlignToCss,
  flexLinePackParseWithOptions,
  flexLinePackToCss,
  flexPackParseWithOptions,
  flexPackToCss,
  flexWrapParseWithOptions,
  flexWrapToCssToCss,
} from "./flex.ts";
import {
  Font,
  type FontFamily,
  type FontSize,
  type FontStretch,
  type FontStyle,
  type FontVariantCaps,
  type FontWeight,
  type LineHeight,
  fontSizeParseWithOptions,
  fontSizeToCssToCss,
  fontVariantCapsParseWithOptions,
  fontVariantCapsToCssToCss,
} from "./font.ts";
import type { CSSWideKeyword } from "./index.ts";
import {
  type GeometryBox,
  type Mask,
  MaskBorder,
  type MaskBorderMode,
  type MaskClip,
  type MaskComposite,
  type MaskMode,
  type MaskType,
  type WebKitMaskComposite,
  type WebKitMaskSourceType,
  maskBorderModeParseWithOptions,
  maskBorderModeToCssToCss,
  maskTypeParseWithOptions,
  maskTypeToCss,
} from "./masking.ts";
import { type OutlineStyle, outlineStyleParseWithOptions, outlineStyleToCss } from "./outline.ts";
import {
  Overflow,
  type OverflowKeyword,
  type TextOverflow,
  overflowKeywordParseWithOptions,
  overflowKeywordToCssToCss,
  textOverflowParseWithOptions,
  textOverflowToCss,
} from "./overflow.ts";
import type { Position } from "./position.ts";
import { AspectRatio, type BoxSizing, type MaxSize, type Size } from "./size.ts";
import { type Direction, type TextShadow, directionParseWithOptions, directionToCssToCss } from "./text.ts";
import {
  type BackfaceVisibility,
  type Perspective,
  type Rotate,
  type Scale,
  type TransformBox,
  TransformList,
  type TransformStyle,
  type Translate,
  backfaceVisibilityParseWithOptions,
  backfaceVisibilityToCss,
  perspectiveEql,
  perspectiveParseWithOptions,
  perspectiveToCss,
  rotateEql,
  scaleEql,
  transformBoxParseWithOptions,
  transformBoxToCss,
  transformStyleParseWithOptions,
  transformStyleToCss,
  translateEql,
} from "./transform.ts";
import {
  type Transition,
  type ViewTransitionGroup,
  type ViewTransitionName,
  viewTransitionGroupDeepClone,
  viewTransitionGroupEql,
  viewTransitionGroupParseWithOptions,
  viewTransitionGroupToCss,
  viewTransitionNameDeepClone,
  viewTransitionNameEql,
  viewTransitionNameParseWithOptions,
  viewTransitionNameToCss,
} from "./transition.ts";
import type { ColorScheme } from "./ui.ts";
import type { Targets } from "../targets.ts";
import type { AlphaValue } from "../values/alpha.ts";
import { type CssColor, cssColorEql, cssColorToCssToCss } from "../values/color.ts";
import type { EasingFunction } from "../values/easing.ts";
import {
  type NoneOrCustomIdentList,
  isReservedCustomIdent,
  noneOrCustomIdentListDeepClone,
  noneOrCustomIdentListEql,
} from "../values/ident.ts";
import type { Image } from "../values/image.ts";
import {
  type Length,
  type LengthOrNumber,
  type LengthPercentageOrAuto,
  type LengthValue,
  type OfLength2,
  lengthPercentageOrAutoParseWithOptions,
  lengthPercentageOrAutoToCssToCss,
} from "../values/length.ts";
import type { DimensionPercentage, OfDimensionPercentageLengthValue } from "../values/percentage.ts";
import type { HorizontalPositionKeyword, PositionComponent, VerticalPositionKeyword } from "../values/position.ts";
import type { Time } from "../values/time.ts";
import type { Wyhash } from "../../wyhash/index.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";

const RESETS_ALL_TABLE: Lasting<Bytes[]> = [
  letters("initial"),
  letters("inherit"),
  letters("unset"),
  letters("revert"),
  letters("revert-layer"),
  letters("revert-rule"),
];

/** Discriminant-only tag for `Property` / `PropertyId`. */
export const enum PropertyIdTag {
  BackgroundColor,
  BackgroundImage,
  BackgroundPositionX,
  BackgroundPositionY,
  BackgroundPosition,
  BackgroundSize,
  BackgroundRepeat,
  BackgroundAttachment,
  BackgroundClip,
  BackgroundOrigin,
  Background,
  BoxShadow,
  Opacity,
  Color,
  Display,
  Visibility,
  Width,
  Height,
  MinWidth,
  MinHeight,
  MaxWidth,
  MaxHeight,
  BlockSize,
  InlineSize,
  MinBlockSize,
  MinInlineSize,
  MaxBlockSize,
  MaxInlineSize,
  BoxSizing,
  AspectRatio,
  Overflow,
  OverflowX,
  OverflowY,
  TextOverflow,
  Position,
  Top,
  Bottom,
  Left,
  Right,
  InsetBlockStart,
  InsetBlockEnd,
  InsetInlineStart,
  InsetInlineEnd,
  InsetBlock,
  InsetInline,
  Inset,
  BorderSpacing,
  BorderTopColor,
  BorderBottomColor,
  BorderLeftColor,
  BorderRightColor,
  BorderBlockStartColor,
  BorderBlockEndColor,
  BorderInlineStartColor,
  BorderInlineEndColor,
  BorderTopStyle,
  BorderBottomStyle,
  BorderLeftStyle,
  BorderRightStyle,
  BorderBlockStartStyle,
  BorderBlockEndStyle,
  BorderInlineStartStyle,
  BorderInlineEndStyle,
  BorderTopWidth,
  BorderBottomWidth,
  BorderLeftWidth,
  BorderRightWidth,
  BorderBlockStartWidth,
  BorderBlockEndWidth,
  BorderInlineStartWidth,
  BorderInlineEndWidth,
  BorderTopLeftRadius,
  BorderTopRightRadius,
  BorderBottomLeftRadius,
  BorderBottomRightRadius,
  BorderStartStartRadius,
  BorderStartEndRadius,
  BorderEndStartRadius,
  BorderEndEndRadius,
  BorderRadius,
  BorderImageSource,
  BorderImageOutset,
  BorderImageRepeat,
  BorderImageWidth,
  BorderImageSlice,
  BorderImage,
  BorderColor,
  BorderStyle,
  BorderWidth,
  BorderBlockColor,
  BorderBlockStyle,
  BorderBlockWidth,
  BorderInlineColor,
  BorderInlineStyle,
  BorderInlineWidth,
  Border,
  BorderTop,
  BorderBottom,
  BorderLeft,
  BorderRight,
  BorderBlock,
  BorderBlockStart,
  BorderBlockEnd,
  BorderInline,
  BorderInlineStart,
  BorderInlineEnd,
  Outline,
  OutlineColor,
  OutlineStyle,
  OutlineWidth,
  FlexDirection,
  FlexWrap,
  FlexFlow,
  FlexGrow,
  FlexShrink,
  FlexBasis,
  Flex,
  Order,
  AlignContent,
  JustifyContent,
  PlaceContent,
  AlignSelf,
  JustifySelf,
  PlaceSelf,
  AlignItems,
  JustifyItems,
  PlaceItems,
  RowGap,
  ColumnGap,
  Gap,
  BoxOrient,
  BoxDirection,
  BoxOrdinalGroup,
  BoxAlign,
  BoxFlex,
  BoxFlexGroup,
  BoxPack,
  BoxLines,
  FlexPack,
  FlexOrder,
  FlexAlign,
  FlexItemAlign,
  FlexLinePack,
  FlexPositive,
  FlexNegative,
  FlexPreferredSize,
  MarginTop,
  MarginBottom,
  MarginLeft,
  MarginRight,
  MarginBlockStart,
  MarginBlockEnd,
  MarginInlineStart,
  MarginInlineEnd,
  MarginBlock,
  MarginInline,
  Margin,
  PaddingTop,
  PaddingBottom,
  PaddingLeft,
  PaddingRight,
  PaddingBlockStart,
  PaddingBlockEnd,
  PaddingInlineStart,
  PaddingInlineEnd,
  PaddingBlock,
  PaddingInline,
  Padding,
  ScrollMarginTop,
  ScrollMarginBottom,
  ScrollMarginLeft,
  ScrollMarginRight,
  ScrollMarginBlockStart,
  ScrollMarginBlockEnd,
  ScrollMarginInlineStart,
  ScrollMarginInlineEnd,
  ScrollMarginBlock,
  ScrollMarginInline,
  ScrollMargin,
  ScrollPaddingTop,
  ScrollPaddingBottom,
  ScrollPaddingLeft,
  ScrollPaddingRight,
  ScrollPaddingBlockStart,
  ScrollPaddingBlockEnd,
  ScrollPaddingInlineStart,
  ScrollPaddingInlineEnd,
  ScrollPaddingBlock,
  ScrollPaddingInline,
  ScrollPadding,
  FontWeight,
  FontSize,
  FontStretch,
  FontFamily,
  FontStyle,
  FontVariantCaps,
  LineHeight,
  Font,
  TransitionProperty,
  TransitionDuration,
  TransitionDelay,
  TransitionTimingFunction,
  Transition,
  Animation,
  AnimationName,
  Transform,
  TransformOrigin,
  TransformStyle,
  TransformBox,
  BackfaceVisibility,
  Perspective,
  PerspectiveOrigin,
  Translate,
  Rotate,
  Scale,
  TextDecorationColor,
  TextEmphasisColor,
  TextShadow,
  Direction,
  Composes,
  MaskImage,
  MaskMode,
  MaskRepeat,
  MaskPositionX,
  MaskPositionY,
  MaskPosition,
  MaskClip,
  MaskOrigin,
  MaskSize,
  MaskComposite,
  MaskType,
  Mask,
  MaskBorderSource,
  MaskBorderMode,
  MaskBorderSlice,
  MaskBorderWidth,
  MaskBorderOutset,
  MaskBorderRepeat,
  MaskBorder,
  WebKitMaskComposite,
  MaskSourceType,
  MaskBoxImage,
  MaskBoxImageSource,
  MaskBoxImageSlice,
  MaskBoxImageWidth,
  MaskBoxImageOutset,
  MaskBoxImageRepeat,
  ColorScheme,
  ViewTransitionName,
  ViewTransitionClass,
  ViewTransitionGroup,
  All,
  Unparsed,
  Custom,
}

export const PROPERTY_ID_TAG_VARIANTS: Lasting<PropertyIdTag[]> = [
  PropertyIdTag.BackgroundColor,
  PropertyIdTag.BackgroundImage,
  PropertyIdTag.BackgroundPositionX,
  PropertyIdTag.BackgroundPositionY,
  PropertyIdTag.BackgroundPosition,
  PropertyIdTag.BackgroundSize,
  PropertyIdTag.BackgroundRepeat,
  PropertyIdTag.BackgroundAttachment,
  PropertyIdTag.BackgroundClip,
  PropertyIdTag.BackgroundOrigin,
  PropertyIdTag.Background,
  PropertyIdTag.BoxShadow,
  PropertyIdTag.Opacity,
  PropertyIdTag.Color,
  PropertyIdTag.Display,
  PropertyIdTag.Visibility,
  PropertyIdTag.Width,
  PropertyIdTag.Height,
  PropertyIdTag.MinWidth,
  PropertyIdTag.MinHeight,
  PropertyIdTag.MaxWidth,
  PropertyIdTag.MaxHeight,
  PropertyIdTag.BlockSize,
  PropertyIdTag.InlineSize,
  PropertyIdTag.MinBlockSize,
  PropertyIdTag.MinInlineSize,
  PropertyIdTag.MaxBlockSize,
  PropertyIdTag.MaxInlineSize,
  PropertyIdTag.BoxSizing,
  PropertyIdTag.AspectRatio,
  PropertyIdTag.Overflow,
  PropertyIdTag.OverflowX,
  PropertyIdTag.OverflowY,
  PropertyIdTag.TextOverflow,
  PropertyIdTag.Position,
  PropertyIdTag.Top,
  PropertyIdTag.Bottom,
  PropertyIdTag.Left,
  PropertyIdTag.Right,
  PropertyIdTag.InsetBlockStart,
  PropertyIdTag.InsetBlockEnd,
  PropertyIdTag.InsetInlineStart,
  PropertyIdTag.InsetInlineEnd,
  PropertyIdTag.InsetBlock,
  PropertyIdTag.InsetInline,
  PropertyIdTag.Inset,
  PropertyIdTag.BorderSpacing,
  PropertyIdTag.BorderTopColor,
  PropertyIdTag.BorderBottomColor,
  PropertyIdTag.BorderLeftColor,
  PropertyIdTag.BorderRightColor,
  PropertyIdTag.BorderBlockStartColor,
  PropertyIdTag.BorderBlockEndColor,
  PropertyIdTag.BorderInlineStartColor,
  PropertyIdTag.BorderInlineEndColor,
  PropertyIdTag.BorderTopStyle,
  PropertyIdTag.BorderBottomStyle,
  PropertyIdTag.BorderLeftStyle,
  PropertyIdTag.BorderRightStyle,
  PropertyIdTag.BorderBlockStartStyle,
  PropertyIdTag.BorderBlockEndStyle,
  PropertyIdTag.BorderInlineStartStyle,
  PropertyIdTag.BorderInlineEndStyle,
  PropertyIdTag.BorderTopWidth,
  PropertyIdTag.BorderBottomWidth,
  PropertyIdTag.BorderLeftWidth,
  PropertyIdTag.BorderRightWidth,
  PropertyIdTag.BorderBlockStartWidth,
  PropertyIdTag.BorderBlockEndWidth,
  PropertyIdTag.BorderInlineStartWidth,
  PropertyIdTag.BorderInlineEndWidth,
  PropertyIdTag.BorderTopLeftRadius,
  PropertyIdTag.BorderTopRightRadius,
  PropertyIdTag.BorderBottomLeftRadius,
  PropertyIdTag.BorderBottomRightRadius,
  PropertyIdTag.BorderStartStartRadius,
  PropertyIdTag.BorderStartEndRadius,
  PropertyIdTag.BorderEndStartRadius,
  PropertyIdTag.BorderEndEndRadius,
  PropertyIdTag.BorderRadius,
  PropertyIdTag.BorderImageSource,
  PropertyIdTag.BorderImageOutset,
  PropertyIdTag.BorderImageRepeat,
  PropertyIdTag.BorderImageWidth,
  PropertyIdTag.BorderImageSlice,
  PropertyIdTag.BorderImage,
  PropertyIdTag.BorderColor,
  PropertyIdTag.BorderStyle,
  PropertyIdTag.BorderWidth,
  PropertyIdTag.BorderBlockColor,
  PropertyIdTag.BorderBlockStyle,
  PropertyIdTag.BorderBlockWidth,
  PropertyIdTag.BorderInlineColor,
  PropertyIdTag.BorderInlineStyle,
  PropertyIdTag.BorderInlineWidth,
  PropertyIdTag.Border,
  PropertyIdTag.BorderTop,
  PropertyIdTag.BorderBottom,
  PropertyIdTag.BorderLeft,
  PropertyIdTag.BorderRight,
  PropertyIdTag.BorderBlock,
  PropertyIdTag.BorderBlockStart,
  PropertyIdTag.BorderBlockEnd,
  PropertyIdTag.BorderInline,
  PropertyIdTag.BorderInlineStart,
  PropertyIdTag.BorderInlineEnd,
  PropertyIdTag.Outline,
  PropertyIdTag.OutlineColor,
  PropertyIdTag.OutlineStyle,
  PropertyIdTag.OutlineWidth,
  PropertyIdTag.FlexDirection,
  PropertyIdTag.FlexWrap,
  PropertyIdTag.FlexFlow,
  PropertyIdTag.FlexGrow,
  PropertyIdTag.FlexShrink,
  PropertyIdTag.FlexBasis,
  PropertyIdTag.Flex,
  PropertyIdTag.Order,
  PropertyIdTag.AlignContent,
  PropertyIdTag.JustifyContent,
  PropertyIdTag.PlaceContent,
  PropertyIdTag.AlignSelf,
  PropertyIdTag.JustifySelf,
  PropertyIdTag.PlaceSelf,
  PropertyIdTag.AlignItems,
  PropertyIdTag.JustifyItems,
  PropertyIdTag.PlaceItems,
  PropertyIdTag.RowGap,
  PropertyIdTag.ColumnGap,
  PropertyIdTag.Gap,
  PropertyIdTag.BoxOrient,
  PropertyIdTag.BoxDirection,
  PropertyIdTag.BoxOrdinalGroup,
  PropertyIdTag.BoxAlign,
  PropertyIdTag.BoxFlex,
  PropertyIdTag.BoxFlexGroup,
  PropertyIdTag.BoxPack,
  PropertyIdTag.BoxLines,
  PropertyIdTag.FlexPack,
  PropertyIdTag.FlexOrder,
  PropertyIdTag.FlexAlign,
  PropertyIdTag.FlexItemAlign,
  PropertyIdTag.FlexLinePack,
  PropertyIdTag.FlexPositive,
  PropertyIdTag.FlexNegative,
  PropertyIdTag.FlexPreferredSize,
  PropertyIdTag.MarginTop,
  PropertyIdTag.MarginBottom,
  PropertyIdTag.MarginLeft,
  PropertyIdTag.MarginRight,
  PropertyIdTag.MarginBlockStart,
  PropertyIdTag.MarginBlockEnd,
  PropertyIdTag.MarginInlineStart,
  PropertyIdTag.MarginInlineEnd,
  PropertyIdTag.MarginBlock,
  PropertyIdTag.MarginInline,
  PropertyIdTag.Margin,
  PropertyIdTag.PaddingTop,
  PropertyIdTag.PaddingBottom,
  PropertyIdTag.PaddingLeft,
  PropertyIdTag.PaddingRight,
  PropertyIdTag.PaddingBlockStart,
  PropertyIdTag.PaddingBlockEnd,
  PropertyIdTag.PaddingInlineStart,
  PropertyIdTag.PaddingInlineEnd,
  PropertyIdTag.PaddingBlock,
  PropertyIdTag.PaddingInline,
  PropertyIdTag.Padding,
  PropertyIdTag.ScrollMarginTop,
  PropertyIdTag.ScrollMarginBottom,
  PropertyIdTag.ScrollMarginLeft,
  PropertyIdTag.ScrollMarginRight,
  PropertyIdTag.ScrollMarginBlockStart,
  PropertyIdTag.ScrollMarginBlockEnd,
  PropertyIdTag.ScrollMarginInlineStart,
  PropertyIdTag.ScrollMarginInlineEnd,
  PropertyIdTag.ScrollMarginBlock,
  PropertyIdTag.ScrollMarginInline,
  PropertyIdTag.ScrollMargin,
  PropertyIdTag.ScrollPaddingTop,
  PropertyIdTag.ScrollPaddingBottom,
  PropertyIdTag.ScrollPaddingLeft,
  PropertyIdTag.ScrollPaddingRight,
  PropertyIdTag.ScrollPaddingBlockStart,
  PropertyIdTag.ScrollPaddingBlockEnd,
  PropertyIdTag.ScrollPaddingInlineStart,
  PropertyIdTag.ScrollPaddingInlineEnd,
  PropertyIdTag.ScrollPaddingBlock,
  PropertyIdTag.ScrollPaddingInline,
  PropertyIdTag.ScrollPadding,
  PropertyIdTag.FontWeight,
  PropertyIdTag.FontSize,
  PropertyIdTag.FontStretch,
  PropertyIdTag.FontFamily,
  PropertyIdTag.FontStyle,
  PropertyIdTag.FontVariantCaps,
  PropertyIdTag.LineHeight,
  PropertyIdTag.Font,
  PropertyIdTag.TransitionProperty,
  PropertyIdTag.TransitionDuration,
  PropertyIdTag.TransitionDelay,
  PropertyIdTag.TransitionTimingFunction,
  PropertyIdTag.Transition,
  PropertyIdTag.Animation,
  PropertyIdTag.AnimationName,
  PropertyIdTag.Transform,
  PropertyIdTag.TransformOrigin,
  PropertyIdTag.TransformStyle,
  PropertyIdTag.TransformBox,
  PropertyIdTag.BackfaceVisibility,
  PropertyIdTag.Perspective,
  PropertyIdTag.PerspectiveOrigin,
  PropertyIdTag.Translate,
  PropertyIdTag.Rotate,
  PropertyIdTag.Scale,
  PropertyIdTag.TextDecorationColor,
  PropertyIdTag.TextEmphasisColor,
  PropertyIdTag.TextShadow,
  PropertyIdTag.Direction,
  PropertyIdTag.Composes,
  PropertyIdTag.MaskImage,
  PropertyIdTag.MaskMode,
  PropertyIdTag.MaskRepeat,
  PropertyIdTag.MaskPositionX,
  PropertyIdTag.MaskPositionY,
  PropertyIdTag.MaskPosition,
  PropertyIdTag.MaskClip,
  PropertyIdTag.MaskOrigin,
  PropertyIdTag.MaskSize,
  PropertyIdTag.MaskComposite,
  PropertyIdTag.MaskType,
  PropertyIdTag.Mask,
  PropertyIdTag.MaskBorderSource,
  PropertyIdTag.MaskBorderMode,
  PropertyIdTag.MaskBorderSlice,
  PropertyIdTag.MaskBorderWidth,
  PropertyIdTag.MaskBorderOutset,
  PropertyIdTag.MaskBorderRepeat,
  PropertyIdTag.MaskBorder,
  PropertyIdTag.WebKitMaskComposite,
  PropertyIdTag.MaskSourceType,
  PropertyIdTag.MaskBoxImage,
  PropertyIdTag.MaskBoxImageSource,
  PropertyIdTag.MaskBoxImageSlice,
  PropertyIdTag.MaskBoxImageWidth,
  PropertyIdTag.MaskBoxImageOutset,
  PropertyIdTag.MaskBoxImageRepeat,
  PropertyIdTag.ColorScheme,
  PropertyIdTag.ViewTransitionName,
  PropertyIdTag.ViewTransitionClass,
  PropertyIdTag.ViewTransitionGroup,
  PropertyIdTag.All,
  PropertyIdTag.Unparsed,
  PropertyIdTag.Custom,
];

/** A property name and, if it can have one, the vendor prefix it is written with. */
export const enum PropertyIdKind {
  BackgroundColor,
  BackgroundImage,
  BackgroundPositionX,
  BackgroundPositionY,
  BackgroundPosition,
  BackgroundSize,
  BackgroundRepeat,
  BackgroundAttachment,
  BackgroundClip,
  BackgroundOrigin,
  Background,
  BoxShadow,
  Opacity,
  Color,
  Display,
  Visibility,
  Width,
  Height,
  MinWidth,
  MinHeight,
  MaxWidth,
  MaxHeight,
  BlockSize,
  InlineSize,
  MinBlockSize,
  MinInlineSize,
  MaxBlockSize,
  MaxInlineSize,
  BoxSizing,
  AspectRatio,
  Overflow,
  OverflowX,
  OverflowY,
  TextOverflow,
  Position,
  Top,
  Bottom,
  Left,
  Right,
  InsetBlockStart,
  InsetBlockEnd,
  InsetInlineStart,
  InsetInlineEnd,
  InsetBlock,
  InsetInline,
  Inset,
  BorderSpacing,
  BorderTopColor,
  BorderBottomColor,
  BorderLeftColor,
  BorderRightColor,
  BorderBlockStartColor,
  BorderBlockEndColor,
  BorderInlineStartColor,
  BorderInlineEndColor,
  BorderTopStyle,
  BorderBottomStyle,
  BorderLeftStyle,
  BorderRightStyle,
  BorderBlockStartStyle,
  BorderBlockEndStyle,
  BorderInlineStartStyle,
  BorderInlineEndStyle,
  BorderTopWidth,
  BorderBottomWidth,
  BorderLeftWidth,
  BorderRightWidth,
  BorderBlockStartWidth,
  BorderBlockEndWidth,
  BorderInlineStartWidth,
  BorderInlineEndWidth,
  BorderTopLeftRadius,
  BorderTopRightRadius,
  BorderBottomLeftRadius,
  BorderBottomRightRadius,
  BorderStartStartRadius,
  BorderStartEndRadius,
  BorderEndStartRadius,
  BorderEndEndRadius,
  BorderRadius,
  BorderImageSource,
  BorderImageOutset,
  BorderImageRepeat,
  BorderImageWidth,
  BorderImageSlice,
  BorderImage,
  BorderColor,
  BorderStyle,
  BorderWidth,
  BorderBlockColor,
  BorderBlockStyle,
  BorderBlockWidth,
  BorderInlineColor,
  BorderInlineStyle,
  BorderInlineWidth,
  Border,
  BorderTop,
  BorderBottom,
  BorderLeft,
  BorderRight,
  BorderBlock,
  BorderBlockStart,
  BorderBlockEnd,
  BorderInline,
  BorderInlineStart,
  BorderInlineEnd,
  Outline,
  OutlineColor,
  OutlineStyle,
  OutlineWidth,
  FlexDirection,
  FlexWrap,
  FlexFlow,
  FlexGrow,
  FlexShrink,
  FlexBasis,
  Flex,
  Order,
  AlignContent,
  JustifyContent,
  PlaceContent,
  AlignSelf,
  JustifySelf,
  PlaceSelf,
  AlignItems,
  JustifyItems,
  PlaceItems,
  RowGap,
  ColumnGap,
  Gap,
  BoxOrient,
  BoxDirection,
  BoxOrdinalGroup,
  BoxAlign,
  BoxFlex,
  BoxFlexGroup,
  BoxPack,
  BoxLines,
  FlexPack,
  FlexOrder,
  FlexAlign,
  FlexItemAlign,
  FlexLinePack,
  FlexPositive,
  FlexNegative,
  FlexPreferredSize,
  MarginTop,
  MarginBottom,
  MarginLeft,
  MarginRight,
  MarginBlockStart,
  MarginBlockEnd,
  MarginInlineStart,
  MarginInlineEnd,
  MarginBlock,
  MarginInline,
  Margin,
  PaddingTop,
  PaddingBottom,
  PaddingLeft,
  PaddingRight,
  PaddingBlockStart,
  PaddingBlockEnd,
  PaddingInlineStart,
  PaddingInlineEnd,
  PaddingBlock,
  PaddingInline,
  Padding,
  ScrollMarginTop,
  ScrollMarginBottom,
  ScrollMarginLeft,
  ScrollMarginRight,
  ScrollMarginBlockStart,
  ScrollMarginBlockEnd,
  ScrollMarginInlineStart,
  ScrollMarginInlineEnd,
  ScrollMarginBlock,
  ScrollMarginInline,
  ScrollMargin,
  ScrollPaddingTop,
  ScrollPaddingBottom,
  ScrollPaddingLeft,
  ScrollPaddingRight,
  ScrollPaddingBlockStart,
  ScrollPaddingBlockEnd,
  ScrollPaddingInlineStart,
  ScrollPaddingInlineEnd,
  ScrollPaddingBlock,
  ScrollPaddingInline,
  ScrollPadding,
  FontWeight,
  FontSize,
  FontStretch,
  FontFamily,
  FontStyle,
  FontVariantCaps,
  LineHeight,
  Font,
  TransitionProperty,
  TransitionDuration,
  TransitionDelay,
  TransitionTimingFunction,
  Transition,
  Animation,
  AnimationName,
  Transform,
  TransformOrigin,
  TransformStyle,
  TransformBox,
  BackfaceVisibility,
  Perspective,
  PerspectiveOrigin,
  Translate,
  Rotate,
  Scale,
  TextDecorationColor,
  TextEmphasisColor,
  TextShadow,
  Direction,
  Composes,
  MaskImage,
  MaskMode,
  MaskRepeat,
  MaskPositionX,
  MaskPositionY,
  MaskPosition,
  MaskClip,
  MaskOrigin,
  MaskSize,
  MaskComposite,
  MaskType,
  Mask,
  MaskBorderSource,
  MaskBorderMode,
  MaskBorderSlice,
  MaskBorderWidth,
  MaskBorderOutset,
  MaskBorderRepeat,
  MaskBorder,
  WebKitMaskComposite,
  MaskSourceType,
  MaskBoxImage,
  MaskBoxImageSource,
  MaskBoxImageSlice,
  MaskBoxImageWidth,
  MaskBoxImageOutset,
  MaskBoxImageRepeat,
  ColorScheme,
  ViewTransitionName,
  ViewTransitionClass,
  ViewTransitionGroup,
  All,
  /** Never built: it lines the discriminants up with the tags, so `tag()` is arithmetic. */
  Unparsed,
  Custom,
}
export type PropertyId =
  | { readonly kind: PropertyIdKind.BackgroundColor }
  | { readonly kind: PropertyIdKind.BackgroundImage }
  | { readonly kind: PropertyIdKind.BackgroundPositionX }
  | { readonly kind: PropertyIdKind.BackgroundPositionY }
  | { readonly kind: PropertyIdKind.BackgroundPosition }
  | { readonly kind: PropertyIdKind.BackgroundSize }
  | { readonly kind: PropertyIdKind.BackgroundRepeat }
  | { readonly kind: PropertyIdKind.BackgroundAttachment }
  | { readonly kind: PropertyIdKind.BackgroundClip; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BackgroundOrigin }
  | { readonly kind: PropertyIdKind.Background }
  | { readonly kind: PropertyIdKind.BoxShadow; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Opacity }
  | { readonly kind: PropertyIdKind.Color }
  | { readonly kind: PropertyIdKind.Display }
  | { readonly kind: PropertyIdKind.Visibility }
  | { readonly kind: PropertyIdKind.Width }
  | { readonly kind: PropertyIdKind.Height }
  | { readonly kind: PropertyIdKind.MinWidth }
  | { readonly kind: PropertyIdKind.MinHeight }
  | { readonly kind: PropertyIdKind.MaxWidth }
  | { readonly kind: PropertyIdKind.MaxHeight }
  | { readonly kind: PropertyIdKind.BlockSize }
  | { readonly kind: PropertyIdKind.InlineSize }
  | { readonly kind: PropertyIdKind.MinBlockSize }
  | { readonly kind: PropertyIdKind.MinInlineSize }
  | { readonly kind: PropertyIdKind.MaxBlockSize }
  | { readonly kind: PropertyIdKind.MaxInlineSize }
  | { readonly kind: PropertyIdKind.BoxSizing; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.AspectRatio }
  | { readonly kind: PropertyIdKind.Overflow }
  | { readonly kind: PropertyIdKind.OverflowX }
  | { readonly kind: PropertyIdKind.OverflowY }
  | { readonly kind: PropertyIdKind.TextOverflow; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Position }
  | { readonly kind: PropertyIdKind.Top }
  | { readonly kind: PropertyIdKind.Bottom }
  | { readonly kind: PropertyIdKind.Left }
  | { readonly kind: PropertyIdKind.Right }
  | { readonly kind: PropertyIdKind.InsetBlockStart }
  | { readonly kind: PropertyIdKind.InsetBlockEnd }
  | { readonly kind: PropertyIdKind.InsetInlineStart }
  | { readonly kind: PropertyIdKind.InsetInlineEnd }
  | { readonly kind: PropertyIdKind.InsetBlock }
  | { readonly kind: PropertyIdKind.InsetInline }
  | { readonly kind: PropertyIdKind.Inset }
  | { readonly kind: PropertyIdKind.BorderSpacing }
  | { readonly kind: PropertyIdKind.BorderTopColor }
  | { readonly kind: PropertyIdKind.BorderBottomColor }
  | { readonly kind: PropertyIdKind.BorderLeftColor }
  | { readonly kind: PropertyIdKind.BorderRightColor }
  | { readonly kind: PropertyIdKind.BorderBlockStartColor }
  | { readonly kind: PropertyIdKind.BorderBlockEndColor }
  | { readonly kind: PropertyIdKind.BorderInlineStartColor }
  | { readonly kind: PropertyIdKind.BorderInlineEndColor }
  | { readonly kind: PropertyIdKind.BorderTopStyle }
  | { readonly kind: PropertyIdKind.BorderBottomStyle }
  | { readonly kind: PropertyIdKind.BorderLeftStyle }
  | { readonly kind: PropertyIdKind.BorderRightStyle }
  | { readonly kind: PropertyIdKind.BorderBlockStartStyle }
  | { readonly kind: PropertyIdKind.BorderBlockEndStyle }
  | { readonly kind: PropertyIdKind.BorderInlineStartStyle }
  | { readonly kind: PropertyIdKind.BorderInlineEndStyle }
  | { readonly kind: PropertyIdKind.BorderTopWidth }
  | { readonly kind: PropertyIdKind.BorderBottomWidth }
  | { readonly kind: PropertyIdKind.BorderLeftWidth }
  | { readonly kind: PropertyIdKind.BorderRightWidth }
  | { readonly kind: PropertyIdKind.BorderBlockStartWidth }
  | { readonly kind: PropertyIdKind.BorderBlockEndWidth }
  | { readonly kind: PropertyIdKind.BorderInlineStartWidth }
  | { readonly kind: PropertyIdKind.BorderInlineEndWidth }
  | { readonly kind: PropertyIdKind.BorderTopLeftRadius; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderTopRightRadius; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderBottomLeftRadius; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderBottomRightRadius; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderStartStartRadius }
  | { readonly kind: PropertyIdKind.BorderStartEndRadius }
  | { readonly kind: PropertyIdKind.BorderEndStartRadius }
  | { readonly kind: PropertyIdKind.BorderEndEndRadius }
  | { readonly kind: PropertyIdKind.BorderRadius; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderImageSource }
  | { readonly kind: PropertyIdKind.BorderImageOutset }
  | { readonly kind: PropertyIdKind.BorderImageRepeat }
  | { readonly kind: PropertyIdKind.BorderImageWidth }
  | { readonly kind: PropertyIdKind.BorderImageSlice }
  | { readonly kind: PropertyIdKind.BorderImage; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BorderColor }
  | { readonly kind: PropertyIdKind.BorderStyle }
  | { readonly kind: PropertyIdKind.BorderWidth }
  | { readonly kind: PropertyIdKind.BorderBlockColor }
  | { readonly kind: PropertyIdKind.BorderBlockStyle }
  | { readonly kind: PropertyIdKind.BorderBlockWidth }
  | { readonly kind: PropertyIdKind.BorderInlineColor }
  | { readonly kind: PropertyIdKind.BorderInlineStyle }
  | { readonly kind: PropertyIdKind.BorderInlineWidth }
  | { readonly kind: PropertyIdKind.Border }
  | { readonly kind: PropertyIdKind.BorderTop }
  | { readonly kind: PropertyIdKind.BorderBottom }
  | { readonly kind: PropertyIdKind.BorderLeft }
  | { readonly kind: PropertyIdKind.BorderRight }
  | { readonly kind: PropertyIdKind.BorderBlock }
  | { readonly kind: PropertyIdKind.BorderBlockStart }
  | { readonly kind: PropertyIdKind.BorderBlockEnd }
  | { readonly kind: PropertyIdKind.BorderInline }
  | { readonly kind: PropertyIdKind.BorderInlineStart }
  | { readonly kind: PropertyIdKind.BorderInlineEnd }
  | { readonly kind: PropertyIdKind.Outline }
  | { readonly kind: PropertyIdKind.OutlineColor }
  | { readonly kind: PropertyIdKind.OutlineStyle }
  | { readonly kind: PropertyIdKind.OutlineWidth }
  | { readonly kind: PropertyIdKind.FlexDirection; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexWrap; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexFlow; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexGrow; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexShrink; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexBasis; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Flex; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Order; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.AlignContent; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.JustifyContent; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.PlaceContent }
  | { readonly kind: PropertyIdKind.AlignSelf; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.JustifySelf }
  | { readonly kind: PropertyIdKind.PlaceSelf }
  | { readonly kind: PropertyIdKind.AlignItems; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.JustifyItems }
  | { readonly kind: PropertyIdKind.PlaceItems }
  | { readonly kind: PropertyIdKind.RowGap }
  | { readonly kind: PropertyIdKind.ColumnGap }
  | { readonly kind: PropertyIdKind.Gap }
  | { readonly kind: PropertyIdKind.BoxOrient; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxDirection; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxOrdinalGroup; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxAlign; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxFlex; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxFlexGroup; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxPack; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.BoxLines; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexPack; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexOrder; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexAlign; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexItemAlign; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexLinePack; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexPositive; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexNegative; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.FlexPreferredSize; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MarginTop }
  | { readonly kind: PropertyIdKind.MarginBottom }
  | { readonly kind: PropertyIdKind.MarginLeft }
  | { readonly kind: PropertyIdKind.MarginRight }
  | { readonly kind: PropertyIdKind.MarginBlockStart }
  | { readonly kind: PropertyIdKind.MarginBlockEnd }
  | { readonly kind: PropertyIdKind.MarginInlineStart }
  | { readonly kind: PropertyIdKind.MarginInlineEnd }
  | { readonly kind: PropertyIdKind.MarginBlock }
  | { readonly kind: PropertyIdKind.MarginInline }
  | { readonly kind: PropertyIdKind.Margin }
  | { readonly kind: PropertyIdKind.PaddingTop }
  | { readonly kind: PropertyIdKind.PaddingBottom }
  | { readonly kind: PropertyIdKind.PaddingLeft }
  | { readonly kind: PropertyIdKind.PaddingRight }
  | { readonly kind: PropertyIdKind.PaddingBlockStart }
  | { readonly kind: PropertyIdKind.PaddingBlockEnd }
  | { readonly kind: PropertyIdKind.PaddingInlineStart }
  | { readonly kind: PropertyIdKind.PaddingInlineEnd }
  | { readonly kind: PropertyIdKind.PaddingBlock }
  | { readonly kind: PropertyIdKind.PaddingInline }
  | { readonly kind: PropertyIdKind.Padding }
  | { readonly kind: PropertyIdKind.ScrollMarginTop }
  | { readonly kind: PropertyIdKind.ScrollMarginBottom }
  | { readonly kind: PropertyIdKind.ScrollMarginLeft }
  | { readonly kind: PropertyIdKind.ScrollMarginRight }
  | { readonly kind: PropertyIdKind.ScrollMarginBlockStart }
  | { readonly kind: PropertyIdKind.ScrollMarginBlockEnd }
  | { readonly kind: PropertyIdKind.ScrollMarginInlineStart }
  | { readonly kind: PropertyIdKind.ScrollMarginInlineEnd }
  | { readonly kind: PropertyIdKind.ScrollMarginBlock }
  | { readonly kind: PropertyIdKind.ScrollMarginInline }
  | { readonly kind: PropertyIdKind.ScrollMargin }
  | { readonly kind: PropertyIdKind.ScrollPaddingTop }
  | { readonly kind: PropertyIdKind.ScrollPaddingBottom }
  | { readonly kind: PropertyIdKind.ScrollPaddingLeft }
  | { readonly kind: PropertyIdKind.ScrollPaddingRight }
  | { readonly kind: PropertyIdKind.ScrollPaddingBlockStart }
  | { readonly kind: PropertyIdKind.ScrollPaddingBlockEnd }
  | { readonly kind: PropertyIdKind.ScrollPaddingInlineStart }
  | { readonly kind: PropertyIdKind.ScrollPaddingInlineEnd }
  | { readonly kind: PropertyIdKind.ScrollPaddingBlock }
  | { readonly kind: PropertyIdKind.ScrollPaddingInline }
  | { readonly kind: PropertyIdKind.ScrollPadding }
  | { readonly kind: PropertyIdKind.FontWeight }
  | { readonly kind: PropertyIdKind.FontSize }
  | { readonly kind: PropertyIdKind.FontStretch }
  | { readonly kind: PropertyIdKind.FontFamily }
  | { readonly kind: PropertyIdKind.FontStyle }
  | { readonly kind: PropertyIdKind.FontVariantCaps }
  | { readonly kind: PropertyIdKind.LineHeight }
  | { readonly kind: PropertyIdKind.Font }
  | { readonly kind: PropertyIdKind.TransitionProperty; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransitionDuration; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransitionDelay; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransitionTimingFunction; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Transition; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Animation; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.AnimationName; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Transform; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransformOrigin; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransformStyle; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TransformBox }
  | { readonly kind: PropertyIdKind.BackfaceVisibility; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Perspective; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.PerspectiveOrigin; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.Translate }
  | { readonly kind: PropertyIdKind.Rotate }
  | { readonly kind: PropertyIdKind.Scale }
  | { readonly kind: PropertyIdKind.TextDecorationColor; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TextEmphasisColor; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.TextShadow }
  | { readonly kind: PropertyIdKind.Direction }
  | { readonly kind: PropertyIdKind.Composes }
  | { readonly kind: PropertyIdKind.MaskImage; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskMode }
  | { readonly kind: PropertyIdKind.MaskRepeat; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskPositionX }
  | { readonly kind: PropertyIdKind.MaskPositionY }
  | { readonly kind: PropertyIdKind.MaskPosition; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskClip; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskOrigin; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskSize; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskComposite }
  | { readonly kind: PropertyIdKind.MaskType }
  | { readonly kind: PropertyIdKind.Mask; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBorderSource }
  | { readonly kind: PropertyIdKind.MaskBorderMode }
  | { readonly kind: PropertyIdKind.MaskBorderSlice }
  | { readonly kind: PropertyIdKind.MaskBorderWidth }
  | { readonly kind: PropertyIdKind.MaskBorderOutset }
  | { readonly kind: PropertyIdKind.MaskBorderRepeat }
  | { readonly kind: PropertyIdKind.MaskBorder }
  | { readonly kind: PropertyIdKind.WebKitMaskComposite }
  | { readonly kind: PropertyIdKind.MaskSourceType; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImage; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImageSource; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImageSlice; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImageWidth; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImageOutset; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.MaskBoxImageRepeat; readonly value: VendorPrefix }
  | { readonly kind: PropertyIdKind.ColorScheme }
  | { readonly kind: PropertyIdKind.ViewTransitionName }
  | { readonly kind: PropertyIdKind.ViewTransitionClass }
  | { readonly kind: PropertyIdKind.ViewTransitionGroup }
  | { readonly kind: PropertyIdKind.All }
  | { readonly kind: PropertyIdKind.Unparsed }
  | { readonly kind: PropertyIdKind.Custom; readonly value: CustomPropertyName };

/** A parsed declaration value. A prefixed property carries `(value, VendorPrefix)`. */
export const enum PropertyTablePropertyKind {
  BackgroundColor,
  BackgroundImage,
  BackgroundPositionX,
  BackgroundPositionY,
  BackgroundPosition,
  BackgroundSize,
  BackgroundRepeat,
  BackgroundAttachment,
  BackgroundClip,
  BackgroundOrigin,
  Background,
  BoxShadow,
  Opacity,
  Color,
  Display,
  Visibility,
  Width,
  Height,
  MinWidth,
  MinHeight,
  MaxWidth,
  MaxHeight,
  BlockSize,
  InlineSize,
  MinBlockSize,
  MinInlineSize,
  MaxBlockSize,
  MaxInlineSize,
  BoxSizing,
  AspectRatio,
  Overflow,
  OverflowX,
  OverflowY,
  TextOverflow,
  Position,
  Top,
  Bottom,
  Left,
  Right,
  InsetBlockStart,
  InsetBlockEnd,
  InsetInlineStart,
  InsetInlineEnd,
  InsetBlock,
  InsetInline,
  Inset,
  BorderSpacing,
  BorderTopColor,
  BorderBottomColor,
  BorderLeftColor,
  BorderRightColor,
  BorderBlockStartColor,
  BorderBlockEndColor,
  BorderInlineStartColor,
  BorderInlineEndColor,
  BorderTopStyle,
  BorderBottomStyle,
  BorderLeftStyle,
  BorderRightStyle,
  BorderBlockStartStyle,
  BorderBlockEndStyle,
  BorderInlineStartStyle,
  BorderInlineEndStyle,
  BorderTopWidth,
  BorderBottomWidth,
  BorderLeftWidth,
  BorderRightWidth,
  BorderBlockStartWidth,
  BorderBlockEndWidth,
  BorderInlineStartWidth,
  BorderInlineEndWidth,
  BorderTopLeftRadius,
  BorderTopRightRadius,
  BorderBottomLeftRadius,
  BorderBottomRightRadius,
  BorderStartStartRadius,
  BorderStartEndRadius,
  BorderEndStartRadius,
  BorderEndEndRadius,
  BorderRadius,
  BorderImageSource,
  BorderImageOutset,
  BorderImageRepeat,
  BorderImageWidth,
  BorderImageSlice,
  BorderImage,
  BorderColor,
  BorderStyle,
  BorderWidth,
  BorderBlockColor,
  BorderBlockStyle,
  BorderBlockWidth,
  BorderInlineColor,
  BorderInlineStyle,
  BorderInlineWidth,
  Border,
  BorderTop,
  BorderBottom,
  BorderLeft,
  BorderRight,
  BorderBlock,
  BorderBlockStart,
  BorderBlockEnd,
  BorderInline,
  BorderInlineStart,
  BorderInlineEnd,
  Outline,
  OutlineColor,
  OutlineStyle,
  OutlineWidth,
  FlexDirection,
  FlexWrap,
  FlexFlow,
  FlexGrow,
  FlexShrink,
  FlexBasis,
  Flex,
  Order,
  AlignContent,
  JustifyContent,
  PlaceContent,
  AlignSelf,
  JustifySelf,
  PlaceSelf,
  AlignItems,
  JustifyItems,
  PlaceItems,
  RowGap,
  ColumnGap,
  Gap,
  BoxOrient,
  BoxDirection,
  BoxOrdinalGroup,
  BoxAlign,
  BoxFlex,
  BoxFlexGroup,
  BoxPack,
  BoxLines,
  FlexPack,
  FlexOrder,
  FlexAlign,
  FlexItemAlign,
  FlexLinePack,
  FlexPositive,
  FlexNegative,
  FlexPreferredSize,
  MarginTop,
  MarginBottom,
  MarginLeft,
  MarginRight,
  MarginBlockStart,
  MarginBlockEnd,
  MarginInlineStart,
  MarginInlineEnd,
  MarginBlock,
  MarginInline,
  Margin,
  PaddingTop,
  PaddingBottom,
  PaddingLeft,
  PaddingRight,
  PaddingBlockStart,
  PaddingBlockEnd,
  PaddingInlineStart,
  PaddingInlineEnd,
  PaddingBlock,
  PaddingInline,
  Padding,
  ScrollMarginTop,
  ScrollMarginBottom,
  ScrollMarginLeft,
  ScrollMarginRight,
  ScrollMarginBlockStart,
  ScrollMarginBlockEnd,
  ScrollMarginInlineStart,
  ScrollMarginInlineEnd,
  ScrollMarginBlock,
  ScrollMarginInline,
  ScrollMargin,
  ScrollPaddingTop,
  ScrollPaddingBottom,
  ScrollPaddingLeft,
  ScrollPaddingRight,
  ScrollPaddingBlockStart,
  ScrollPaddingBlockEnd,
  ScrollPaddingInlineStart,
  ScrollPaddingInlineEnd,
  ScrollPaddingBlock,
  ScrollPaddingInline,
  ScrollPadding,
  FontWeight,
  FontSize,
  FontStretch,
  FontFamily,
  FontStyle,
  FontVariantCaps,
  LineHeight,
  Font,
  TransitionProperty,
  TransitionDuration,
  TransitionDelay,
  TransitionTimingFunction,
  Transition,
  Animation,
  AnimationName,
  Transform,
  TransformOrigin,
  TransformStyle,
  TransformBox,
  BackfaceVisibility,
  Perspective,
  PerspectiveOrigin,
  Translate,
  Rotate,
  Scale,
  TextDecorationColor,
  TextEmphasisColor,
  TextShadow,
  Direction,
  Composes,
  MaskImage,
  MaskMode,
  MaskRepeat,
  MaskPositionX,
  MaskPositionY,
  MaskPosition,
  MaskClip,
  MaskOrigin,
  MaskSize,
  MaskComposite,
  MaskType,
  Mask,
  MaskBorderSource,
  MaskBorderMode,
  MaskBorderSlice,
  MaskBorderWidth,
  MaskBorderOutset,
  MaskBorderRepeat,
  MaskBorder,
  WebKitMaskComposite,
  MaskSourceType,
  MaskBoxImage,
  MaskBoxImageSource,
  MaskBoxImageSlice,
  MaskBoxImageWidth,
  MaskBoxImageOutset,
  MaskBoxImageRepeat,
  ColorScheme,
  ViewTransitionName,
  ViewTransitionClass,
  ViewTransitionGroup,
  All,
  Unparsed,
  Custom,
}
export type PropertyTableProperty =
  | { readonly kind: PropertyTablePropertyKind.BackgroundColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BackgroundImage; readonly value: Pinned<Vec<Image>> }
  | {
      readonly kind: PropertyTablePropertyKind.BackgroundPositionX;
      readonly value: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>;
    }
  | {
      readonly kind: PropertyTablePropertyKind.BackgroundPositionY;
      readonly value: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>;
    }
  | { readonly kind: PropertyTablePropertyKind.BackgroundPosition; readonly value: Pinned<Vec<BackgroundPosition>> }
  | { readonly kind: PropertyTablePropertyKind.BackgroundSize; readonly value: Pinned<Vec<BackgroundSize>> }
  | { readonly kind: PropertyTablePropertyKind.BackgroundRepeat; readonly value: Pinned<Vec<BackgroundRepeat>> }
  | { readonly kind: PropertyTablePropertyKind.BackgroundAttachment; readonly value: Pinned<Vec<BackgroundAttachment>> }
  | { readonly kind: PropertyTablePropertyKind.BackgroundClip; readonly value: [Pinned<Vec<BackgroundClip>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BackgroundOrigin; readonly value: Pinned<Vec<BackgroundOrigin>> }
  | { readonly kind: PropertyTablePropertyKind.Background; readonly value: Pinned<Records<Background>> }
  | { readonly kind: PropertyTablePropertyKind.BoxShadow; readonly value: [Pinned<Records<BoxShadow>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Opacity; readonly value: AlphaValue }
  | { readonly kind: PropertyTablePropertyKind.Color; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.Display; readonly value: Display }
  | { readonly kind: PropertyTablePropertyKind.Visibility; readonly value: Visibility }
  | { readonly kind: PropertyTablePropertyKind.Width; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.Height; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MinWidth; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MinHeight; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MaxWidth; readonly value: MaxSize }
  | { readonly kind: PropertyTablePropertyKind.MaxHeight; readonly value: MaxSize }
  | { readonly kind: PropertyTablePropertyKind.BlockSize; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.InlineSize; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MinBlockSize; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MinInlineSize; readonly value: Size }
  | { readonly kind: PropertyTablePropertyKind.MaxBlockSize; readonly value: MaxSize }
  | { readonly kind: PropertyTablePropertyKind.MaxInlineSize; readonly value: MaxSize }
  | { readonly kind: PropertyTablePropertyKind.BoxSizing; readonly value: [BoxSizing, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.AspectRatio; readonly value: AspectRatio }
  | { readonly kind: PropertyTablePropertyKind.Overflow; readonly value: Overflow }
  | { readonly kind: PropertyTablePropertyKind.OverflowX; readonly value: OverflowKeyword }
  | { readonly kind: PropertyTablePropertyKind.OverflowY; readonly value: OverflowKeyword }
  | { readonly kind: PropertyTablePropertyKind.TextOverflow; readonly value: [TextOverflow, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Position; readonly value: Position }
  | { readonly kind: PropertyTablePropertyKind.Top; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.Bottom; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.Left; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.Right; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.InsetBlockStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.InsetBlockEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.InsetInlineStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.InsetInlineEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.InsetBlock; readonly value: InsetBlock }
  | { readonly kind: PropertyTablePropertyKind.InsetInline; readonly value: InsetInline }
  | { readonly kind: PropertyTablePropertyKind.Inset; readonly value: Inset }
  | { readonly kind: PropertyTablePropertyKind.BorderSpacing; readonly value: Size2D<Length, typeof OfLength2> }
  | { readonly kind: PropertyTablePropertyKind.BorderTopColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderBottomColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderLeftColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderRightColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockStartColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockEndColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineStartColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineEndColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.BorderTopStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderBottomStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderLeftStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderRightStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockStartStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockEndStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineStartStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineEndStyle; readonly value: LineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderTopWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderBottomWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderLeftWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderRightWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockStartWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockEndWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineStartWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineEndWidth; readonly value: BorderSideWidth }
  | {
      readonly kind: PropertyTablePropertyKind.BorderTopLeftRadius;
      readonly value: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix];
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderTopRightRadius;
      readonly value: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix];
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderBottomLeftRadius;
      readonly value: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix];
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderBottomRightRadius;
      readonly value: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix];
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderStartStartRadius;
      readonly value: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderStartEndRadius;
      readonly value: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderEndStartRadius;
      readonly value: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
    }
  | {
      readonly kind: PropertyTablePropertyKind.BorderEndEndRadius;
      readonly value: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
    }
  | { readonly kind: PropertyTablePropertyKind.BorderRadius; readonly value: [Pinned<BorderRadius>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BorderImageSource; readonly value: Image }
  | { readonly kind: PropertyTablePropertyKind.BorderImageOutset; readonly value: Rect2<LengthOrNumber> }
  | { readonly kind: PropertyTablePropertyKind.BorderImageRepeat; readonly value: BorderImageRepeat }
  | { readonly kind: PropertyTablePropertyKind.BorderImageWidth; readonly value: Rect2<BorderImageSideWidth> }
  | { readonly kind: PropertyTablePropertyKind.BorderImageSlice; readonly value: BorderImageSlice }
  | { readonly kind: PropertyTablePropertyKind.BorderImage; readonly value: [Pinned<BorderImage>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BorderColor; readonly value: Pinned<BorderColor> }
  | { readonly kind: PropertyTablePropertyKind.BorderStyle; readonly value: BorderStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderWidth; readonly value: BorderWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockColor; readonly value: BorderBlockColor }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockStyle; readonly value: BorderBlockStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockWidth; readonly value: BorderBlockWidth }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineColor; readonly value: BorderInlineColor }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineStyle; readonly value: BorderInlineStyle }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineWidth; readonly value: BorderInlineWidth }
  | { readonly kind: PropertyTablePropertyKind.Border; readonly value: GenericBorder<LineStyle, 10> }
  | { readonly kind: PropertyTablePropertyKind.BorderTop; readonly value: GenericBorder<LineStyle, 0> }
  | { readonly kind: PropertyTablePropertyKind.BorderBottom; readonly value: GenericBorder<LineStyle, 2> }
  | { readonly kind: PropertyTablePropertyKind.BorderLeft; readonly value: GenericBorder<LineStyle, 3> }
  | { readonly kind: PropertyTablePropertyKind.BorderRight; readonly value: GenericBorder<LineStyle, 1> }
  | { readonly kind: PropertyTablePropertyKind.BorderBlock; readonly value: GenericBorder<LineStyle, 8> }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockStart; readonly value: GenericBorder<LineStyle, 4> }
  | { readonly kind: PropertyTablePropertyKind.BorderBlockEnd; readonly value: GenericBorder<LineStyle, 5> }
  | { readonly kind: PropertyTablePropertyKind.BorderInline; readonly value: GenericBorder<LineStyle, 9> }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineStart; readonly value: GenericBorder<LineStyle, 6> }
  | { readonly kind: PropertyTablePropertyKind.BorderInlineEnd; readonly value: GenericBorder<LineStyle, 7> }
  | { readonly kind: PropertyTablePropertyKind.Outline; readonly value: GenericBorder<OutlineStyle, 11> }
  | { readonly kind: PropertyTablePropertyKind.OutlineColor; readonly value: CssColor }
  | { readonly kind: PropertyTablePropertyKind.OutlineStyle; readonly value: OutlineStyle }
  | { readonly kind: PropertyTablePropertyKind.OutlineWidth; readonly value: BorderSideWidth }
  | { readonly kind: PropertyTablePropertyKind.FlexDirection; readonly value: [FlexDirection, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexWrap; readonly value: [FlexWrap, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexFlow; readonly value: [FlexFlow, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexGrow; readonly value: [f32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexShrink; readonly value: [f32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexBasis; readonly value: [LengthPercentageOrAuto, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Flex; readonly value: [Flex, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Order; readonly value: [i32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.AlignContent; readonly value: [AlignContent, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.JustifyContent; readonly value: [JustifyContent, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.PlaceContent; readonly value: PlaceContent }
  | { readonly kind: PropertyTablePropertyKind.AlignSelf; readonly value: [AlignSelf, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.JustifySelf; readonly value: JustifySelf }
  | { readonly kind: PropertyTablePropertyKind.PlaceSelf; readonly value: PlaceSelf }
  | { readonly kind: PropertyTablePropertyKind.AlignItems; readonly value: [AlignItems, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.JustifyItems; readonly value: JustifyItems }
  | { readonly kind: PropertyTablePropertyKind.PlaceItems; readonly value: PlaceItems }
  | { readonly kind: PropertyTablePropertyKind.RowGap; readonly value: GapValue }
  | { readonly kind: PropertyTablePropertyKind.ColumnGap; readonly value: GapValue }
  | { readonly kind: PropertyTablePropertyKind.Gap; readonly value: Gap }
  | { readonly kind: PropertyTablePropertyKind.BoxOrient; readonly value: [BoxOrient, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxDirection; readonly value: [BoxDirection, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxOrdinalGroup; readonly value: [i32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxAlign; readonly value: [BoxAlign, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxFlex; readonly value: [f32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxFlexGroup; readonly value: [i32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxPack; readonly value: [BoxPack, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.BoxLines; readonly value: [BoxLines, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexPack; readonly value: [FlexPack, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexOrder; readonly value: [i32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexAlign; readonly value: [BoxAlign, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexItemAlign; readonly value: [FlexItemAlign, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexLinePack; readonly value: [FlexLinePack, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexPositive; readonly value: [f32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexNegative; readonly value: [f32, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.FlexPreferredSize; readonly value: [LengthPercentageOrAuto, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MarginTop; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginBottom; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginLeft; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginRight; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginBlockStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginBlockEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginInlineStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginInlineEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.MarginBlock; readonly value: MarginBlock }
  | { readonly kind: PropertyTablePropertyKind.MarginInline; readonly value: MarginInline }
  | { readonly kind: PropertyTablePropertyKind.Margin; readonly value: Margin }
  | { readonly kind: PropertyTablePropertyKind.PaddingTop; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingBottom; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingLeft; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingRight; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingBlockStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingBlockEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingInlineStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingInlineEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.PaddingBlock; readonly value: PaddingBlock }
  | { readonly kind: PropertyTablePropertyKind.PaddingInline; readonly value: PaddingInline }
  | { readonly kind: PropertyTablePropertyKind.Padding; readonly value: Padding }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginTop; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginBottom; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginLeft; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginRight; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginBlockStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginBlockEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginInlineStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginInlineEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginBlock; readonly value: ScrollMarginBlock }
  | { readonly kind: PropertyTablePropertyKind.ScrollMarginInline; readonly value: ScrollMarginInline }
  | { readonly kind: PropertyTablePropertyKind.ScrollMargin; readonly value: ScrollMargin }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingTop; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingBottom; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingLeft; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingRight; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingBlockStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingBlockEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingInlineStart; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingInlineEnd; readonly value: LengthPercentageOrAuto }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingBlock; readonly value: ScrollPaddingBlock }
  | { readonly kind: PropertyTablePropertyKind.ScrollPaddingInline; readonly value: ScrollPaddingInline }
  | { readonly kind: PropertyTablePropertyKind.ScrollPadding; readonly value: ScrollPadding }
  | { readonly kind: PropertyTablePropertyKind.FontWeight; readonly value: FontWeight }
  | { readonly kind: PropertyTablePropertyKind.FontSize; readonly value: FontSize }
  | { readonly kind: PropertyTablePropertyKind.FontStretch; readonly value: FontStretch }
  | { readonly kind: PropertyTablePropertyKind.FontFamily; readonly value: Pinned<Vec<FontFamily>> }
  | { readonly kind: PropertyTablePropertyKind.FontStyle; readonly value: FontStyle }
  | { readonly kind: PropertyTablePropertyKind.FontVariantCaps; readonly value: FontVariantCaps }
  | { readonly kind: PropertyTablePropertyKind.LineHeight; readonly value: LineHeight }
  | { readonly kind: PropertyTablePropertyKind.Font; readonly value: Pinned<Font> }
  | { readonly kind: PropertyTablePropertyKind.TransitionProperty; readonly value: [Pinned<Vec<PropertyId>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransitionDuration; readonly value: [Pinned<Vec<Time>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransitionDelay; readonly value: [Pinned<Vec<Time>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransitionTimingFunction; readonly value: [Pinned<Vec<EasingFunction>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Transition; readonly value: [Pinned<Vec<Transition>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Animation; readonly value: [Pinned<Records<Animation>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.AnimationName; readonly value: [Pinned<Vec<AnimationName>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Transform; readonly value: [TransformList, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransformOrigin; readonly value: [Position, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransformStyle; readonly value: [TransformStyle, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TransformBox; readonly value: TransformBox }
  | { readonly kind: PropertyTablePropertyKind.BackfaceVisibility; readonly value: [BackfaceVisibility, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Perspective; readonly value: [Perspective, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.PerspectiveOrigin; readonly value: [Position, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.Translate; readonly value: Translate }
  | { readonly kind: PropertyTablePropertyKind.Rotate; readonly value: Rotate }
  | { readonly kind: PropertyTablePropertyKind.Scale; readonly value: Scale }
  | { readonly kind: PropertyTablePropertyKind.TextDecorationColor; readonly value: [CssColor, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TextEmphasisColor; readonly value: [CssColor, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.TextShadow; readonly value: Pinned<Vec<TextShadow>> }
  | { readonly kind: PropertyTablePropertyKind.Direction; readonly value: Direction }
  | { readonly kind: PropertyTablePropertyKind.Composes; readonly value: Pinned<Composes> }
  | { readonly kind: PropertyTablePropertyKind.MaskImage; readonly value: [Pinned<Vec<Image>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskMode; readonly value: Pinned<Vec<MaskMode>> }
  | { readonly kind: PropertyTablePropertyKind.MaskRepeat; readonly value: [Pinned<Vec<BackgroundRepeat>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskPositionX; readonly value: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>> }
  | { readonly kind: PropertyTablePropertyKind.MaskPositionY; readonly value: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>> }
  | { readonly kind: PropertyTablePropertyKind.MaskPosition; readonly value: [Pinned<Vec<Position>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskClip; readonly value: [Pinned<Vec<MaskClip>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskOrigin; readonly value: [Pinned<Vec<GeometryBox>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskSize; readonly value: [Pinned<Vec<BackgroundSize>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskComposite; readonly value: Pinned<Vec<MaskComposite>> }
  | { readonly kind: PropertyTablePropertyKind.MaskType; readonly value: MaskType }
  | { readonly kind: PropertyTablePropertyKind.Mask; readonly value: [Pinned<Records<Mask>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderSource; readonly value: Image }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderMode; readonly value: MaskBorderMode }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderSlice; readonly value: BorderImageSlice }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderWidth; readonly value: Rect2<BorderImageSideWidth> }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderOutset; readonly value: Rect2<LengthOrNumber> }
  | { readonly kind: PropertyTablePropertyKind.MaskBorderRepeat; readonly value: BorderImageRepeat }
  | { readonly kind: PropertyTablePropertyKind.MaskBorder; readonly value: Pinned<MaskBorder> }
  | { readonly kind: PropertyTablePropertyKind.WebKitMaskComposite; readonly value: Pinned<Vec<WebKitMaskComposite>> }
  | { readonly kind: PropertyTablePropertyKind.MaskSourceType; readonly value: [Pinned<Vec<WebKitMaskSourceType>>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImage; readonly value: [Pinned<BorderImage>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImageSource; readonly value: [Image, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImageSlice; readonly value: [BorderImageSlice, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImageWidth; readonly value: [Rect2<BorderImageSideWidth>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImageOutset; readonly value: [Rect2<LengthOrNumber>, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.MaskBoxImageRepeat; readonly value: [BorderImageRepeat, VendorPrefix] }
  | { readonly kind: PropertyTablePropertyKind.ColorScheme; readonly value: ColorScheme }
  | { readonly kind: PropertyTablePropertyKind.ViewTransitionName; readonly value: ViewTransitionName }
  | { readonly kind: PropertyTablePropertyKind.ViewTransitionClass; readonly value: NoneOrCustomIdentList }
  | { readonly kind: PropertyTablePropertyKind.ViewTransitionGroup; readonly value: ViewTransitionGroup }
  | { readonly kind: PropertyTablePropertyKind.All; readonly value: CSSWideKeyword }
  | { readonly kind: PropertyTablePropertyKind.Unparsed; readonly value: Pinned<UnparsedProperty> }
  | { readonly kind: PropertyTablePropertyKind.Custom; readonly value: CustomProperty };

/** The caniuse entry for the prefixes that targets need. A `legacy` name has none. */
function propertyIdTagPrefixFeature(self: PropertyIdTag): Feature | null {
  switch (self) {
    case PropertyIdTag.BackgroundClip:
      return Feature.BackgroundClip;
    case PropertyIdTag.BoxShadow:
      return Feature.BoxShadow;
    case PropertyIdTag.BoxSizing:
      return Feature.BoxSizing;
    case PropertyIdTag.TextOverflow:
      return Feature.TextOverflow;
    case PropertyIdTag.BorderTopLeftRadius:
      return Feature.BorderTopLeftRadius;
    case PropertyIdTag.BorderTopRightRadius:
      return Feature.BorderTopRightRadius;
    case PropertyIdTag.BorderBottomLeftRadius:
      return Feature.BorderBottomLeftRadius;
    case PropertyIdTag.BorderBottomRightRadius:
      return Feature.BorderBottomRightRadius;
    case PropertyIdTag.BorderRadius:
      return Feature.BorderRadius;
    case PropertyIdTag.BorderImage:
      return Feature.BorderImage;
    case PropertyIdTag.FlexDirection:
      return Feature.FlexDirection;
    case PropertyIdTag.FlexWrap:
      return Feature.FlexWrap;
    case PropertyIdTag.FlexFlow:
      return Feature.FlexFlow;
    case PropertyIdTag.FlexGrow:
      return Feature.FlexGrow;
    case PropertyIdTag.FlexShrink:
      return Feature.FlexShrink;
    case PropertyIdTag.FlexBasis:
      return Feature.FlexBasis;
    case PropertyIdTag.Flex:
      return Feature.Flex;
    case PropertyIdTag.Order:
      return Feature.Order;
    case PropertyIdTag.AlignContent:
      return Feature.AlignContent;
    case PropertyIdTag.JustifyContent:
      return Feature.JustifyContent;
    case PropertyIdTag.AlignSelf:
      return Feature.AlignSelf;
    case PropertyIdTag.AlignItems:
      return Feature.AlignItems;
    case PropertyIdTag.BoxOrient:
    case PropertyIdTag.BoxDirection:
    case PropertyIdTag.BoxOrdinalGroup:
    case PropertyIdTag.BoxAlign:
    case PropertyIdTag.BoxFlex:
    case PropertyIdTag.BoxFlexGroup:
    case PropertyIdTag.BoxPack:
    case PropertyIdTag.BoxLines:
    case PropertyIdTag.FlexPack:
    case PropertyIdTag.FlexOrder:
    case PropertyIdTag.FlexAlign:
    case PropertyIdTag.FlexItemAlign:
    case PropertyIdTag.FlexLinePack:
    case PropertyIdTag.FlexPositive:
    case PropertyIdTag.FlexNegative:
    case PropertyIdTag.FlexPreferredSize:
      return null;
    case PropertyIdTag.TransitionProperty:
      return Feature.TransitionProperty;
    case PropertyIdTag.TransitionDuration:
      return Feature.TransitionDuration;
    case PropertyIdTag.TransitionDelay:
      return Feature.TransitionDelay;
    case PropertyIdTag.TransitionTimingFunction:
      return Feature.TransitionTimingFunction;
    case PropertyIdTag.Transition:
      return Feature.Transition;
    case PropertyIdTag.Animation:
      return Feature.Animation;
    case PropertyIdTag.AnimationName:
      return Feature.AnimationName;
    case PropertyIdTag.Transform:
      return Feature.Transform;
    case PropertyIdTag.TransformOrigin:
      return Feature.TransformOrigin;
    case PropertyIdTag.TransformStyle:
      return Feature.TransformStyle;
    case PropertyIdTag.BackfaceVisibility:
      return Feature.BackfaceVisibility;
    case PropertyIdTag.Perspective:
      return Feature.Perspective;
    case PropertyIdTag.PerspectiveOrigin:
      return Feature.PerspectiveOrigin;
    case PropertyIdTag.TextDecorationColor:
      return Feature.TextDecorationColor;
    case PropertyIdTag.TextEmphasisColor:
      return Feature.TextEmphasisColor;
    case PropertyIdTag.MaskImage:
      return Feature.MaskImage;
    case PropertyIdTag.MaskRepeat:
      return Feature.MaskRepeat;
    case PropertyIdTag.MaskPosition:
      return Feature.MaskPosition;
    case PropertyIdTag.MaskClip:
      return Feature.MaskClip;
    case PropertyIdTag.MaskOrigin:
      return Feature.MaskOrigin;
    case PropertyIdTag.MaskSize:
      return Feature.MaskSize;
    case PropertyIdTag.Mask:
      return Feature.Mask;
    case PropertyIdTag.MaskSourceType:
    case PropertyIdTag.MaskBoxImage:
    case PropertyIdTag.MaskBoxImageSource:
    case PropertyIdTag.MaskBoxImageSlice:
    case PropertyIdTag.MaskBoxImageWidth:
    case PropertyIdTag.MaskBoxImageOutset:
    case PropertyIdTag.MaskBoxImageRepeat:
      return null;
    default:
      return null;
  }
}

/** Indexed by `PropertyIdTag`. */
const NAMES: Lasting<Bytes[]> = [
  letters("background-color"),
  letters("background-image"),
  letters("background-position-x"),
  letters("background-position-y"),
  letters("background-position"),
  letters("background-size"),
  letters("background-repeat"),
  letters("background-attachment"),
  letters("background-clip"),
  letters("background-origin"),
  letters("background"),
  letters("box-shadow"),
  letters("opacity"),
  letters("color"),
  letters("display"),
  letters("visibility"),
  letters("width"),
  letters("height"),
  letters("min-width"),
  letters("min-height"),
  letters("max-width"),
  letters("max-height"),
  letters("block-size"),
  letters("inline-size"),
  letters("min-block-size"),
  letters("min-inline-size"),
  letters("max-block-size"),
  letters("max-inline-size"),
  letters("box-sizing"),
  letters("aspect-ratio"),
  letters("overflow"),
  letters("overflow-x"),
  letters("overflow-y"),
  letters("text-overflow"),
  letters("position"),
  letters("top"),
  letters("bottom"),
  letters("left"),
  letters("right"),
  letters("inset-block-start"),
  letters("inset-block-end"),
  letters("inset-inline-start"),
  letters("inset-inline-end"),
  letters("inset-block"),
  letters("inset-inline"),
  letters("inset"),
  letters("border-spacing"),
  letters("border-top-color"),
  letters("border-bottom-color"),
  letters("border-left-color"),
  letters("border-right-color"),
  letters("border-block-start-color"),
  letters("border-block-end-color"),
  letters("border-inline-start-color"),
  letters("border-inline-end-color"),
  letters("border-top-style"),
  letters("border-bottom-style"),
  letters("border-left-style"),
  letters("border-right-style"),
  letters("border-block-start-style"),
  letters("border-block-end-style"),
  letters("border-inline-start-style"),
  letters("border-inline-end-style"),
  letters("border-top-width"),
  letters("border-bottom-width"),
  letters("border-left-width"),
  letters("border-right-width"),
  letters("border-block-start-width"),
  letters("border-block-end-width"),
  letters("border-inline-start-width"),
  letters("border-inline-end-width"),
  letters("border-top-left-radius"),
  letters("border-top-right-radius"),
  letters("border-bottom-left-radius"),
  letters("border-bottom-right-radius"),
  letters("border-start-start-radius"),
  letters("border-start-end-radius"),
  letters("border-end-start-radius"),
  letters("border-end-end-radius"),
  letters("border-radius"),
  letters("border-image-source"),
  letters("border-image-outset"),
  letters("border-image-repeat"),
  letters("border-image-width"),
  letters("border-image-slice"),
  letters("border-image"),
  letters("border-color"),
  letters("border-style"),
  letters("border-width"),
  letters("border-block-color"),
  letters("border-block-style"),
  letters("border-block-width"),
  letters("border-inline-color"),
  letters("border-inline-style"),
  letters("border-inline-width"),
  letters("border"),
  letters("border-top"),
  letters("border-bottom"),
  letters("border-left"),
  letters("border-right"),
  letters("border-block"),
  letters("border-block-start"),
  letters("border-block-end"),
  letters("border-inline"),
  letters("border-inline-start"),
  letters("border-inline-end"),
  letters("outline"),
  letters("outline-color"),
  letters("outline-style"),
  letters("outline-width"),
  letters("flex-direction"),
  letters("flex-wrap"),
  letters("flex-flow"),
  letters("flex-grow"),
  letters("flex-shrink"),
  letters("flex-basis"),
  letters("flex"),
  letters("order"),
  letters("align-content"),
  letters("justify-content"),
  letters("place-content"),
  letters("align-self"),
  letters("justify-self"),
  letters("place-self"),
  letters("align-items"),
  letters("justify-items"),
  letters("place-items"),
  letters("row-gap"),
  letters("column-gap"),
  letters("gap"),
  letters("box-orient"),
  letters("box-direction"),
  letters("box-ordinal-group"),
  letters("box-align"),
  letters("box-flex"),
  letters("box-flex-group"),
  letters("box-pack"),
  letters("box-lines"),
  letters("flex-pack"),
  letters("flex-order"),
  letters("flex-align"),
  letters("flex-item-align"),
  letters("flex-line-pack"),
  letters("flex-positive"),
  letters("flex-negative"),
  letters("flex-preferred-size"),
  letters("margin-top"),
  letters("margin-bottom"),
  letters("margin-left"),
  letters("margin-right"),
  letters("margin-block-start"),
  letters("margin-block-end"),
  letters("margin-inline-start"),
  letters("margin-inline-end"),
  letters("margin-block"),
  letters("margin-inline"),
  letters("margin"),
  letters("padding-top"),
  letters("padding-bottom"),
  letters("padding-left"),
  letters("padding-right"),
  letters("padding-block-start"),
  letters("padding-block-end"),
  letters("padding-inline-start"),
  letters("padding-inline-end"),
  letters("padding-block"),
  letters("padding-inline"),
  letters("padding"),
  letters("scroll-margin-top"),
  letters("scroll-margin-bottom"),
  letters("scroll-margin-left"),
  letters("scroll-margin-right"),
  letters("scroll-margin-block-start"),
  letters("scroll-margin-block-end"),
  letters("scroll-margin-inline-start"),
  letters("scroll-margin-inline-end"),
  letters("scroll-margin-block"),
  letters("scroll-margin-inline"),
  letters("scroll-margin"),
  letters("scroll-padding-top"),
  letters("scroll-padding-bottom"),
  letters("scroll-padding-left"),
  letters("scroll-padding-right"),
  letters("scroll-padding-block-start"),
  letters("scroll-padding-block-end"),
  letters("scroll-padding-inline-start"),
  letters("scroll-padding-inline-end"),
  letters("scroll-padding-block"),
  letters("scroll-padding-inline"),
  letters("scroll-padding"),
  letters("font-weight"),
  letters("font-size"),
  letters("font-stretch"),
  letters("font-family"),
  letters("font-style"),
  letters("font-variant-caps"),
  letters("line-height"),
  letters("font"),
  letters("transition-property"),
  letters("transition-duration"),
  letters("transition-delay"),
  letters("transition-timing-function"),
  letters("transition"),
  letters("animation"),
  letters("animation-name"),
  letters("transform"),
  letters("transform-origin"),
  letters("transform-style"),
  letters("transform-box"),
  letters("backface-visibility"),
  letters("perspective"),
  letters("perspective-origin"),
  letters("translate"),
  letters("rotate"),
  letters("scale"),
  letters("text-decoration-color"),
  letters("text-emphasis-color"),
  letters("text-shadow"),
  letters("direction"),
  letters("composes"),
  letters("mask-image"),
  letters("mask-mode"),
  letters("mask-repeat"),
  letters("mask-position-x"),
  letters("mask-position-y"),
  letters("mask-position"),
  letters("mask-clip"),
  letters("mask-origin"),
  letters("mask-size"),
  letters("mask-composite"),
  letters("mask-type"),
  letters("mask"),
  letters("mask-border-source"),
  letters("mask-border-mode"),
  letters("mask-border-slice"),
  letters("mask-border-width"),
  letters("mask-border-outset"),
  letters("mask-border-repeat"),
  letters("mask-border"),
  letters("-webkit-mask-composite"),
  letters("mask-source-type"),
  letters("mask-box-image"),
  letters("mask-box-image-source"),
  letters("mask-box-image-slice"),
  letters("mask-box-image-width"),
  letters("mask-box-image-outset"),
  letters("mask-box-image-repeat"),
  letters("color-scheme"),
  letters("view-transition-name"),
  letters("view-transition-class"),
  letters("view-transition-group"),
  letters("all"),
  letters("unparsed"),
  letters("custom"),
];

export function propertyIdTagName(self: PropertyIdTag): Bytes {
  return NAMES[self];
}

export function propertyIdTag(self: PropertyId): PropertyIdTag {
  return self.kind as int;
}

/** `null` if the name is unknown or cannot be written with `prefix`. */
function propertyIdFromNameAndPrefix(name: Bytes, prefix: VendorPrefix): PropertyId | null {
  "use inline";
  const asciiCaseInsensitive: [VendorPrefix, (a: VendorPrefix) => PropertyId] | null = knownGetAsciiCaseInsensitive(name);
  if (asciiCaseInsensitive === null) return null;
  const [allowed, make] = asciiCaseInsensitive;
  return (allowed & prefix) !== 0 ? make(prefix) : null;
}

const KNOWN_MAX_LEN: usize = 27;

const KNOWN_MIN_LEN: usize = 3;

const SORTED_BUCKETS_KNOWN: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [6, 2],
  [22, 6],
  [52, 12],
  [82, 17],
  [117, 22],
  [157, 27],
  [310, 44],
  [0x208, 65],
  [696, 81],
  [864, 95],
  [1124, 115],
  [1292, 127],
  [1442, 137],
  [1634, 149],
  [1872, 163],
  [2196, 181],
  [2595, 202],
  [2755, 210],
  [3007, 222],
  [3117, 227],
  [3278, 234],
  [3398, 239],
  [3573, 246],
  [3677, 250],
  [3704, 251],
];

const SORTED_KEYS_KNOWN: Bytes = bytesOf(
  "gaptopflexfontleftmaskcolorinsetorderrightscalewidthborderbottomheightmarginrotatedisplayopacityoutlinepaddingrow-gapbox-flexbox-packcomposesoverflowpositionanimationbox-alignbox-linesdirectionflex-flowflex-growflex-packflex-wrapfont-sizemask-clipmask-modemask-sizemask-typemax-widthmin-widthtransformtranslatealign-selfbackgroundblock-sizeborder-topbox-orientbox-shadowbox-sizingcolumn-gapflex-alignflex-basisflex-orderfont-stylemargin-topmask-imagemax-heightmin-heightoverflow-xoverflow-yplace-selftransitionvisibilityalign-itemsborder-leftflex-shrinkfont-familyfont-weightinline-sizeinset-blockline-heightmargin-leftmask-bordermask-originmask-repeatpadding-topperspectiveplace-itemstext-shadowaspect-ratioborder-blockborder-colorborder-imageborder-rightborder-styleborder-widthcolor-schemefont-stretchinset-inlinejustify-selfmargin-blockmargin-rightpadding-leftalign-contentborder-bottomborder-inlineborder-radiusbox-directionflex-negativeflex-positivejustify-itemsmargin-bottommargin-inlinemask-positionoutline-coloroutline-styleoutline-widthpadding-blockpadding-rightplace-contentscroll-margintext-overflowtransform-boxanimation-nameborder-spacingbox-flex-groupflex-directionflex-line-packmask-box-imagemask-compositemax-block-sizemin-block-sizepadding-bottompadding-inlinescroll-paddingbackground-clipbackground-sizeflex-item-aligninset-block-endjustify-contentmask-position-xmask-position-ymax-inline-sizemin-inline-sizetransform-stylebackground-colorbackground-imageborder-block-endborder-top-colorborder-top-styleborder-top-widthinset-inline-endmargin-block-endmask-border-modemask-source-typetransform-origintransition-delaybackground-originbackground-repeatborder-inline-endborder-left-colorborder-left-styleborder-left-widthbox-ordinal-groupfont-variant-capsinset-block-startmargin-inline-endmask-border-slicemask-border-widthpadding-block-endscroll-margin-topborder-block-colorborder-block-startborder-block-styleborder-block-widthborder-image-sliceborder-image-widthborder-right-colorborder-right-styleborder-right-widthinset-inline-startmargin-block-startmask-border-outsetmask-border-repeatmask-border-sourcepadding-inline-endperspective-originscroll-margin-leftscroll-padding-topbackface-visibilitybackground-positionborder-bottom-colorborder-bottom-styleborder-bottom-widthborder-image-outsetborder-image-repeatborder-image-sourceborder-inline-colorborder-inline-startborder-inline-styleborder-inline-widthflex-preferred-sizemargin-inline-startpadding-block-startscroll-margin-blockscroll-margin-rightscroll-padding-lefttext-emphasis-colortransition-durationtransition-propertymask-box-image-slicemask-box-image-widthpadding-inline-startscroll-margin-bottomscroll-margin-inlinescroll-padding-blockscroll-padding-rightview-transition-namebackground-attachmentbackground-position-xbackground-position-yborder-end-end-radiusmask-box-image-outsetmask-box-image-repeatmask-box-image-sourcescroll-padding-bottomscroll-padding-inlinetext-decoration-colorview-transition-classview-transition-group-webkit-mask-compositeborder-block-end-colorborder-block-end-styleborder-block-end-widthborder-top-left-radiusborder-end-start-radiusborder-inline-end-colorborder-inline-end-styleborder-inline-end-widthborder-start-end-radiusborder-top-right-radiusscroll-margin-block-endborder-block-start-colorborder-block-start-styleborder-block-start-widthscroll-margin-inline-endscroll-padding-block-endborder-bottom-left-radiusborder-inline-start-colorborder-inline-start-styleborder-inline-start-widthborder-start-start-radiusscroll-margin-block-startscroll-padding-inline-endborder-bottom-right-radiusscroll-margin-inline-startscroll-padding-block-starttransition-timing-functionscroll-padding-inline-start",
);

const SORTED_ORDER_KNOWN: Lasting<u16[]> = [
  129, 35, 116, 197, 37, 231, 13, 45, 117, 38, 214, 16, 95, 36, 17, 156, 213, 14, 12, 106, 167, 127, 134, 136, 219, 30, 34, 203, 133, 137,
  218, 112, 113, 138, 111, 191, 226, 221, 228, 230, 20, 18, 205, 212, 121, 10, 22, 96, 130, 11, 28, 128, 140, 115, 139, 194, 146, 220, 21,
  19, 31, 32, 123, 202, 15, 124, 98, 114, 193, 190, 23, 43, 196, 148, 238, 227, 222, 157, 210, 126, 217, 29, 100, 86, 85, 99, 87, 88, 247,
  192, 44, 122, 154, 149, 159, 118, 97, 103, 79, 131, 144, 143, 125, 147, 155, 225, 107, 108, 109, 165, 160, 120, 178, 33, 208, 204, 46,
  135, 110, 142, 241, 229, 26, 24, 158, 166, 189, 8, 5, 141, 40, 119, 223, 224, 27, 25, 207, 0, 1, 102, 47, 55, 63, 42, 151, 233, 240, 206,
  200, 9, 6, 105, 49, 57, 65, 132, 195, 39, 153, 234, 235, 162, 168, 89, 101, 90, 91, 84, 83, 50, 58, 66, 41, 150, 236, 237, 232, 164, 211,
  170, 179, 209, 4, 48, 56, 64, 81, 82, 80, 92, 104, 93, 94, 145, 152, 161, 176, 171, 181, 216, 199, 198, 243, 244, 163, 169, 177, 187, 182,
  248, 7, 2, 3, 78, 245, 246, 242, 180, 188, 215, 249, 250, 239, 52, 60, 68, 71, 77, 54, 62, 70, 76, 72, 173, 51, 59, 67, 175, 184, 73, 53,
  61, 69, 75, 172, 186, 74, 174, 183, 201, 185,
];

const VALUES_KNOWN: Lasting<[VendorPrefix, (a: VendorPrefix) => PropertyId][]> = [
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundImage })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundPositionX })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundPositionY })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundPosition })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundRepeat })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundAttachment })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BackgroundClip, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BackgroundOrigin })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Background })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxShadow, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Opacity })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Color })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Display })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Visibility })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Width })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Height })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MinWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MinHeight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaxWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaxHeight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BlockSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InlineSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MinBlockSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MinInlineSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaxBlockSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaxInlineSize })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxSizing, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.AspectRatio })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Overflow })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.OverflowX })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.OverflowY })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.TextOverflow, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Position })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Top })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Bottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Left })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Right })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.InsetInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Inset })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderSpacing })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderTopColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBottomColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderLeftColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderRightColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockStartColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockEndColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineStartColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineEndColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderTopStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBottomStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderLeftStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderRightStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockStartStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockEndStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineStartStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineEndStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderTopWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBottomWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderLeftWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderRightWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockStartWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockEndWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineStartWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineEndWidth })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BorderTopLeftRadius, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BorderTopRightRadius, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BorderBottomLeftRadius, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BorderBottomRightRadius, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderStartStartRadius })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderStartEndRadius })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderEndStartRadius })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderEndEndRadius })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BorderRadius, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderImageSource })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderImageOutset })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderImageRepeat })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderImageWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderImageSlice })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.BorderImage, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Border })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderTop })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderLeft })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderRight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.BorderInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Outline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.OutlineColor })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.OutlineStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.OutlineWidth })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexDirection, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexWrap, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexFlow, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.FlexGrow, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.FlexShrink, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.FlexBasis, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.Flex, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.Order, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.AlignContent, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.JustifyContent, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PlaceContent })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.AlignSelf, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.JustifySelf })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PlaceSelf })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.AlignItems, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.JustifyItems })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PlaceItems })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.RowGap })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ColumnGap })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Gap })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxOrient, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxDirection, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxOrdinalGroup, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxAlign, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxFlex, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.BoxFlexGroup, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxPack, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BoxLines, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexPack, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexOrder, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexAlign, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexItemAlign, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexLinePack, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexPositive, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexNegative, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.FlexPreferredSize, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginTop })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginBottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginLeft })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginRight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MarginInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Margin })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingTop })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingBottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingLeft })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingRight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.PaddingInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Padding })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginTop })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginBottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginLeft })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginRight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMarginInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollMargin })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingTop })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingBottom })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingLeft })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingRight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingBlockStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingBlockEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingInlineStart })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingInlineEnd })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingBlock })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPaddingInline })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ScrollPadding })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontWeight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontSize })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontStretch })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontFamily })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontStyle })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.FontVariantCaps })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.LineHeight })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Font })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.TransitionProperty, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.TransitionDuration, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.TransitionDelay, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.TransitionTimingFunction, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS,
    a => {
      return { kind: PropertyIdKind.Transition, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.Animation, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.AnimationName, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.Transform, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ | VENDOR_PREFIX_MS | VENDOR_PREFIX_O,
    a => {
      return { kind: PropertyIdKind.TransformOrigin, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.TransformStyle, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.TransformBox })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.BackfaceVisibility, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.Perspective, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.PerspectiveOrigin, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Translate })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Rotate })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Scale })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT | VENDOR_PREFIX_MOZ,
    a => {
      return { kind: PropertyIdKind.TextDecorationColor, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.TextEmphasisColor, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.TextShadow })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Direction })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.Composes })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskImage, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskMode })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskRepeat, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskPositionX })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskPositionY })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskPosition, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskClip, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskOrigin, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskSize, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskComposite })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskType })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.Mask, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderSource })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderMode })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderSlice })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderWidth })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderOutset })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorderRepeat })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.MaskBorder })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.WebKitMaskComposite })],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskSourceType, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImage, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImageSource, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImageSlice, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImageWidth, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImageOutset, value: a };
    },
  ],
  [
    VENDOR_PREFIX_NONE | VENDOR_PREFIX_WEBKIT,
    a => {
      return { kind: PropertyIdKind.MaskBoxImageRepeat, value: a };
    },
  ],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ColorScheme })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ViewTransitionName })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ViewTransitionClass })],
  [VENDOR_PREFIX_NONE, given => ({ kind: PropertyIdKind.ViewTransitionGroup })],
];

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function knownGetAsciiCaseInsensitive(key: Bytes): [VendorPrefix, (a: VendorPrefix) => PropertyId] | null {
  if (key.length < KNOWN_MIN_LEN || key.length > KNOWN_MAX_LEN) return null;
  const buf = zeros(27);
  const buf2 = cut(buf, 0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const at = knownKeyIndex(buf2);
  return at < 251 ? VALUES_KNOWN[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function knownKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_KNOWN, SORTED_BUCKETS_KNOWN, SORTED_ORDER_KNOWN);
}

/** Looks through `Unparsed` to the property that the value is for. */
export function propertyPropertyId(self: PropertyTableProperty): PropertyId {
  switch (self.kind) {
    case PropertyTablePropertyKind.BackgroundColor:
      return { kind: PropertyIdKind.BackgroundColor };
    case PropertyTablePropertyKind.BackgroundImage:
      return { kind: PropertyIdKind.BackgroundImage };
    case PropertyTablePropertyKind.BackgroundPositionX:
      return { kind: PropertyIdKind.BackgroundPositionX };
    case PropertyTablePropertyKind.BackgroundPositionY:
      return { kind: PropertyIdKind.BackgroundPositionY };
    case PropertyTablePropertyKind.BackgroundPosition:
      return { kind: PropertyIdKind.BackgroundPosition };
    case PropertyTablePropertyKind.BackgroundSize:
      return { kind: PropertyIdKind.BackgroundSize };
    case PropertyTablePropertyKind.BackgroundRepeat:
      return { kind: PropertyIdKind.BackgroundRepeat };
    case PropertyTablePropertyKind.BackgroundAttachment:
      return { kind: PropertyIdKind.BackgroundAttachment };
    case PropertyTablePropertyKind.BackgroundClip:
      return { kind: PropertyIdKind.BackgroundClip, value: self.value[1] };
    case PropertyTablePropertyKind.BackgroundOrigin:
      return { kind: PropertyIdKind.BackgroundOrigin };
    case PropertyTablePropertyKind.Background:
      return { kind: PropertyIdKind.Background };
    case PropertyTablePropertyKind.BoxShadow:
      return { kind: PropertyIdKind.BoxShadow, value: self.value[1] };
    case PropertyTablePropertyKind.Opacity:
      return { kind: PropertyIdKind.Opacity };
    case PropertyTablePropertyKind.Color:
      return { kind: PropertyIdKind.Color };
    case PropertyTablePropertyKind.Display:
      return { kind: PropertyIdKind.Display };
    case PropertyTablePropertyKind.Visibility:
      return { kind: PropertyIdKind.Visibility };
    case PropertyTablePropertyKind.Width:
      return { kind: PropertyIdKind.Width };
    case PropertyTablePropertyKind.Height:
      return { kind: PropertyIdKind.Height };
    case PropertyTablePropertyKind.MinWidth:
      return { kind: PropertyIdKind.MinWidth };
    case PropertyTablePropertyKind.MinHeight:
      return { kind: PropertyIdKind.MinHeight };
    case PropertyTablePropertyKind.MaxWidth:
      return { kind: PropertyIdKind.MaxWidth };
    case PropertyTablePropertyKind.MaxHeight:
      return { kind: PropertyIdKind.MaxHeight };
    case PropertyTablePropertyKind.BlockSize:
      return { kind: PropertyIdKind.BlockSize };
    case PropertyTablePropertyKind.InlineSize:
      return { kind: PropertyIdKind.InlineSize };
    case PropertyTablePropertyKind.MinBlockSize:
      return { kind: PropertyIdKind.MinBlockSize };
    case PropertyTablePropertyKind.MinInlineSize:
      return { kind: PropertyIdKind.MinInlineSize };
    case PropertyTablePropertyKind.MaxBlockSize:
      return { kind: PropertyIdKind.MaxBlockSize };
    case PropertyTablePropertyKind.MaxInlineSize:
      return { kind: PropertyIdKind.MaxInlineSize };
    case PropertyTablePropertyKind.BoxSizing:
      return { kind: PropertyIdKind.BoxSizing, value: self.value[1] };
    case PropertyTablePropertyKind.AspectRatio:
      return { kind: PropertyIdKind.AspectRatio };
    case PropertyTablePropertyKind.Overflow:
      return { kind: PropertyIdKind.Overflow };
    case PropertyTablePropertyKind.OverflowX:
      return { kind: PropertyIdKind.OverflowX };
    case PropertyTablePropertyKind.OverflowY:
      return { kind: PropertyIdKind.OverflowY };
    case PropertyTablePropertyKind.TextOverflow:
      return { kind: PropertyIdKind.TextOverflow, value: self.value[1] };
    case PropertyTablePropertyKind.Position:
      return { kind: PropertyIdKind.Position };
    case PropertyTablePropertyKind.Top:
      return { kind: PropertyIdKind.Top };
    case PropertyTablePropertyKind.Bottom:
      return { kind: PropertyIdKind.Bottom };
    case PropertyTablePropertyKind.Left:
      return { kind: PropertyIdKind.Left };
    case PropertyTablePropertyKind.Right:
      return { kind: PropertyIdKind.Right };
    case PropertyTablePropertyKind.InsetBlockStart:
      return { kind: PropertyIdKind.InsetBlockStart };
    case PropertyTablePropertyKind.InsetBlockEnd:
      return { kind: PropertyIdKind.InsetBlockEnd };
    case PropertyTablePropertyKind.InsetInlineStart:
      return { kind: PropertyIdKind.InsetInlineStart };
    case PropertyTablePropertyKind.InsetInlineEnd:
      return { kind: PropertyIdKind.InsetInlineEnd };
    case PropertyTablePropertyKind.InsetBlock:
      return { kind: PropertyIdKind.InsetBlock };
    case PropertyTablePropertyKind.InsetInline:
      return { kind: PropertyIdKind.InsetInline };
    case PropertyTablePropertyKind.Inset:
      return { kind: PropertyIdKind.Inset };
    case PropertyTablePropertyKind.BorderSpacing:
      return { kind: PropertyIdKind.BorderSpacing };
    case PropertyTablePropertyKind.BorderTopColor:
      return { kind: PropertyIdKind.BorderTopColor };
    case PropertyTablePropertyKind.BorderBottomColor:
      return { kind: PropertyIdKind.BorderBottomColor };
    case PropertyTablePropertyKind.BorderLeftColor:
      return { kind: PropertyIdKind.BorderLeftColor };
    case PropertyTablePropertyKind.BorderRightColor:
      return { kind: PropertyIdKind.BorderRightColor };
    case PropertyTablePropertyKind.BorderBlockStartColor:
      return { kind: PropertyIdKind.BorderBlockStartColor };
    case PropertyTablePropertyKind.BorderBlockEndColor:
      return { kind: PropertyIdKind.BorderBlockEndColor };
    case PropertyTablePropertyKind.BorderInlineStartColor:
      return { kind: PropertyIdKind.BorderInlineStartColor };
    case PropertyTablePropertyKind.BorderInlineEndColor:
      return { kind: PropertyIdKind.BorderInlineEndColor };
    case PropertyTablePropertyKind.BorderTopStyle:
      return { kind: PropertyIdKind.BorderTopStyle };
    case PropertyTablePropertyKind.BorderBottomStyle:
      return { kind: PropertyIdKind.BorderBottomStyle };
    case PropertyTablePropertyKind.BorderLeftStyle:
      return { kind: PropertyIdKind.BorderLeftStyle };
    case PropertyTablePropertyKind.BorderRightStyle:
      return { kind: PropertyIdKind.BorderRightStyle };
    case PropertyTablePropertyKind.BorderBlockStartStyle:
      return { kind: PropertyIdKind.BorderBlockStartStyle };
    case PropertyTablePropertyKind.BorderBlockEndStyle:
      return { kind: PropertyIdKind.BorderBlockEndStyle };
    case PropertyTablePropertyKind.BorderInlineStartStyle:
      return { kind: PropertyIdKind.BorderInlineStartStyle };
    case PropertyTablePropertyKind.BorderInlineEndStyle:
      return { kind: PropertyIdKind.BorderInlineEndStyle };
    case PropertyTablePropertyKind.BorderTopWidth:
      return { kind: PropertyIdKind.BorderTopWidth };
    case PropertyTablePropertyKind.BorderBottomWidth:
      return { kind: PropertyIdKind.BorderBottomWidth };
    case PropertyTablePropertyKind.BorderLeftWidth:
      return { kind: PropertyIdKind.BorderLeftWidth };
    case PropertyTablePropertyKind.BorderRightWidth:
      return { kind: PropertyIdKind.BorderRightWidth };
    case PropertyTablePropertyKind.BorderBlockStartWidth:
      return { kind: PropertyIdKind.BorderBlockStartWidth };
    case PropertyTablePropertyKind.BorderBlockEndWidth:
      return { kind: PropertyIdKind.BorderBlockEndWidth };
    case PropertyTablePropertyKind.BorderInlineStartWidth:
      return { kind: PropertyIdKind.BorderInlineStartWidth };
    case PropertyTablePropertyKind.BorderInlineEndWidth:
      return { kind: PropertyIdKind.BorderInlineEndWidth };
    case PropertyTablePropertyKind.BorderTopLeftRadius:
      return { kind: PropertyIdKind.BorderTopLeftRadius, value: self.value[1] };
    case PropertyTablePropertyKind.BorderTopRightRadius:
      return { kind: PropertyIdKind.BorderTopRightRadius, value: self.value[1] };
    case PropertyTablePropertyKind.BorderBottomLeftRadius:
      return { kind: PropertyIdKind.BorderBottomLeftRadius, value: self.value[1] };
    case PropertyTablePropertyKind.BorderBottomRightRadius:
      return { kind: PropertyIdKind.BorderBottomRightRadius, value: self.value[1] };
    case PropertyTablePropertyKind.BorderStartStartRadius:
      return { kind: PropertyIdKind.BorderStartStartRadius };
    case PropertyTablePropertyKind.BorderStartEndRadius:
      return { kind: PropertyIdKind.BorderStartEndRadius };
    case PropertyTablePropertyKind.BorderEndStartRadius:
      return { kind: PropertyIdKind.BorderEndStartRadius };
    case PropertyTablePropertyKind.BorderEndEndRadius:
      return { kind: PropertyIdKind.BorderEndEndRadius };
    case PropertyTablePropertyKind.BorderRadius:
      return { kind: PropertyIdKind.BorderRadius, value: self.value[1] };
    case PropertyTablePropertyKind.BorderImageSource:
      return { kind: PropertyIdKind.BorderImageSource };
    case PropertyTablePropertyKind.BorderImageOutset:
      return { kind: PropertyIdKind.BorderImageOutset };
    case PropertyTablePropertyKind.BorderImageRepeat:
      return { kind: PropertyIdKind.BorderImageRepeat };
    case PropertyTablePropertyKind.BorderImageWidth:
      return { kind: PropertyIdKind.BorderImageWidth };
    case PropertyTablePropertyKind.BorderImageSlice:
      return { kind: PropertyIdKind.BorderImageSlice };
    case PropertyTablePropertyKind.BorderImage:
      return { kind: PropertyIdKind.BorderImage, value: self.value[1] };
    case PropertyTablePropertyKind.BorderColor:
      return { kind: PropertyIdKind.BorderColor };
    case PropertyTablePropertyKind.BorderStyle:
      return { kind: PropertyIdKind.BorderStyle };
    case PropertyTablePropertyKind.BorderWidth:
      return { kind: PropertyIdKind.BorderWidth };
    case PropertyTablePropertyKind.BorderBlockColor:
      return { kind: PropertyIdKind.BorderBlockColor };
    case PropertyTablePropertyKind.BorderBlockStyle:
      return { kind: PropertyIdKind.BorderBlockStyle };
    case PropertyTablePropertyKind.BorderBlockWidth:
      return { kind: PropertyIdKind.BorderBlockWidth };
    case PropertyTablePropertyKind.BorderInlineColor:
      return { kind: PropertyIdKind.BorderInlineColor };
    case PropertyTablePropertyKind.BorderInlineStyle:
      return { kind: PropertyIdKind.BorderInlineStyle };
    case PropertyTablePropertyKind.BorderInlineWidth:
      return { kind: PropertyIdKind.BorderInlineWidth };
    case PropertyTablePropertyKind.Border:
      return { kind: PropertyIdKind.Border };
    case PropertyTablePropertyKind.BorderTop:
      return { kind: PropertyIdKind.BorderTop };
    case PropertyTablePropertyKind.BorderBottom:
      return { kind: PropertyIdKind.BorderBottom };
    case PropertyTablePropertyKind.BorderLeft:
      return { kind: PropertyIdKind.BorderLeft };
    case PropertyTablePropertyKind.BorderRight:
      return { kind: PropertyIdKind.BorderRight };
    case PropertyTablePropertyKind.BorderBlock:
      return { kind: PropertyIdKind.BorderBlock };
    case PropertyTablePropertyKind.BorderBlockStart:
      return { kind: PropertyIdKind.BorderBlockStart };
    case PropertyTablePropertyKind.BorderBlockEnd:
      return { kind: PropertyIdKind.BorderBlockEnd };
    case PropertyTablePropertyKind.BorderInline:
      return { kind: PropertyIdKind.BorderInline };
    case PropertyTablePropertyKind.BorderInlineStart:
      return { kind: PropertyIdKind.BorderInlineStart };
    case PropertyTablePropertyKind.BorderInlineEnd:
      return { kind: PropertyIdKind.BorderInlineEnd };
    case PropertyTablePropertyKind.Outline:
      return { kind: PropertyIdKind.Outline };
    case PropertyTablePropertyKind.OutlineColor:
      return { kind: PropertyIdKind.OutlineColor };
    case PropertyTablePropertyKind.OutlineStyle:
      return { kind: PropertyIdKind.OutlineStyle };
    case PropertyTablePropertyKind.OutlineWidth:
      return { kind: PropertyIdKind.OutlineWidth };
    case PropertyTablePropertyKind.FlexDirection:
      return { kind: PropertyIdKind.FlexDirection, value: self.value[1] };
    case PropertyTablePropertyKind.FlexWrap:
      return { kind: PropertyIdKind.FlexWrap, value: self.value[1] };
    case PropertyTablePropertyKind.FlexFlow:
      return { kind: PropertyIdKind.FlexFlow, value: self.value[1] };
    case PropertyTablePropertyKind.FlexGrow:
      return { kind: PropertyIdKind.FlexGrow, value: self.value[1] };
    case PropertyTablePropertyKind.FlexShrink:
      return { kind: PropertyIdKind.FlexShrink, value: self.value[1] };
    case PropertyTablePropertyKind.FlexBasis:
      return { kind: PropertyIdKind.FlexBasis, value: self.value[1] };
    case PropertyTablePropertyKind.Flex:
      return { kind: PropertyIdKind.Flex, value: self.value[1] };
    case PropertyTablePropertyKind.Order:
      return { kind: PropertyIdKind.Order, value: self.value[1] };
    case PropertyTablePropertyKind.AlignContent:
      return { kind: PropertyIdKind.AlignContent, value: self.value[1] };
    case PropertyTablePropertyKind.JustifyContent:
      return { kind: PropertyIdKind.JustifyContent, value: self.value[1] };
    case PropertyTablePropertyKind.PlaceContent:
      return { kind: PropertyIdKind.PlaceContent };
    case PropertyTablePropertyKind.AlignSelf:
      return { kind: PropertyIdKind.AlignSelf, value: self.value[1] };
    case PropertyTablePropertyKind.JustifySelf:
      return { kind: PropertyIdKind.JustifySelf };
    case PropertyTablePropertyKind.PlaceSelf:
      return { kind: PropertyIdKind.PlaceSelf };
    case PropertyTablePropertyKind.AlignItems:
      return { kind: PropertyIdKind.AlignItems, value: self.value[1] };
    case PropertyTablePropertyKind.JustifyItems:
      return { kind: PropertyIdKind.JustifyItems };
    case PropertyTablePropertyKind.PlaceItems:
      return { kind: PropertyIdKind.PlaceItems };
    case PropertyTablePropertyKind.RowGap:
      return { kind: PropertyIdKind.RowGap };
    case PropertyTablePropertyKind.ColumnGap:
      return { kind: PropertyIdKind.ColumnGap };
    case PropertyTablePropertyKind.Gap:
      return { kind: PropertyIdKind.Gap };
    case PropertyTablePropertyKind.BoxOrient:
      return { kind: PropertyIdKind.BoxOrient, value: self.value[1] };
    case PropertyTablePropertyKind.BoxDirection:
      return { kind: PropertyIdKind.BoxDirection, value: self.value[1] };
    case PropertyTablePropertyKind.BoxOrdinalGroup:
      return { kind: PropertyIdKind.BoxOrdinalGroup, value: self.value[1] };
    case PropertyTablePropertyKind.BoxAlign:
      return { kind: PropertyIdKind.BoxAlign, value: self.value[1] };
    case PropertyTablePropertyKind.BoxFlex:
      return { kind: PropertyIdKind.BoxFlex, value: self.value[1] };
    case PropertyTablePropertyKind.BoxFlexGroup:
      return { kind: PropertyIdKind.BoxFlexGroup, value: self.value[1] };
    case PropertyTablePropertyKind.BoxPack:
      return { kind: PropertyIdKind.BoxPack, value: self.value[1] };
    case PropertyTablePropertyKind.BoxLines:
      return { kind: PropertyIdKind.BoxLines, value: self.value[1] };
    case PropertyTablePropertyKind.FlexPack:
      return { kind: PropertyIdKind.FlexPack, value: self.value[1] };
    case PropertyTablePropertyKind.FlexOrder:
      return { kind: PropertyIdKind.FlexOrder, value: self.value[1] };
    case PropertyTablePropertyKind.FlexAlign:
      return { kind: PropertyIdKind.FlexAlign, value: self.value[1] };
    case PropertyTablePropertyKind.FlexItemAlign:
      return { kind: PropertyIdKind.FlexItemAlign, value: self.value[1] };
    case PropertyTablePropertyKind.FlexLinePack:
      return { kind: PropertyIdKind.FlexLinePack, value: self.value[1] };
    case PropertyTablePropertyKind.FlexPositive:
      return { kind: PropertyIdKind.FlexPositive, value: self.value[1] };
    case PropertyTablePropertyKind.FlexNegative:
      return { kind: PropertyIdKind.FlexNegative, value: self.value[1] };
    case PropertyTablePropertyKind.FlexPreferredSize:
      return { kind: PropertyIdKind.FlexPreferredSize, value: self.value[1] };
    case PropertyTablePropertyKind.MarginTop:
      return { kind: PropertyIdKind.MarginTop };
    case PropertyTablePropertyKind.MarginBottom:
      return { kind: PropertyIdKind.MarginBottom };
    case PropertyTablePropertyKind.MarginLeft:
      return { kind: PropertyIdKind.MarginLeft };
    case PropertyTablePropertyKind.MarginRight:
      return { kind: PropertyIdKind.MarginRight };
    case PropertyTablePropertyKind.MarginBlockStart:
      return { kind: PropertyIdKind.MarginBlockStart };
    case PropertyTablePropertyKind.MarginBlockEnd:
      return { kind: PropertyIdKind.MarginBlockEnd };
    case PropertyTablePropertyKind.MarginInlineStart:
      return { kind: PropertyIdKind.MarginInlineStart };
    case PropertyTablePropertyKind.MarginInlineEnd:
      return { kind: PropertyIdKind.MarginInlineEnd };
    case PropertyTablePropertyKind.MarginBlock:
      return { kind: PropertyIdKind.MarginBlock };
    case PropertyTablePropertyKind.MarginInline:
      return { kind: PropertyIdKind.MarginInline };
    case PropertyTablePropertyKind.Margin:
      return { kind: PropertyIdKind.Margin };
    case PropertyTablePropertyKind.PaddingTop:
      return { kind: PropertyIdKind.PaddingTop };
    case PropertyTablePropertyKind.PaddingBottom:
      return { kind: PropertyIdKind.PaddingBottom };
    case PropertyTablePropertyKind.PaddingLeft:
      return { kind: PropertyIdKind.PaddingLeft };
    case PropertyTablePropertyKind.PaddingRight:
      return { kind: PropertyIdKind.PaddingRight };
    case PropertyTablePropertyKind.PaddingBlockStart:
      return { kind: PropertyIdKind.PaddingBlockStart };
    case PropertyTablePropertyKind.PaddingBlockEnd:
      return { kind: PropertyIdKind.PaddingBlockEnd };
    case PropertyTablePropertyKind.PaddingInlineStart:
      return { kind: PropertyIdKind.PaddingInlineStart };
    case PropertyTablePropertyKind.PaddingInlineEnd:
      return { kind: PropertyIdKind.PaddingInlineEnd };
    case PropertyTablePropertyKind.PaddingBlock:
      return { kind: PropertyIdKind.PaddingBlock };
    case PropertyTablePropertyKind.PaddingInline:
      return { kind: PropertyIdKind.PaddingInline };
    case PropertyTablePropertyKind.Padding:
      return { kind: PropertyIdKind.Padding };
    case PropertyTablePropertyKind.ScrollMarginTop:
      return { kind: PropertyIdKind.ScrollMarginTop };
    case PropertyTablePropertyKind.ScrollMarginBottom:
      return { kind: PropertyIdKind.ScrollMarginBottom };
    case PropertyTablePropertyKind.ScrollMarginLeft:
      return { kind: PropertyIdKind.ScrollMarginLeft };
    case PropertyTablePropertyKind.ScrollMarginRight:
      return { kind: PropertyIdKind.ScrollMarginRight };
    case PropertyTablePropertyKind.ScrollMarginBlockStart:
      return { kind: PropertyIdKind.ScrollMarginBlockStart };
    case PropertyTablePropertyKind.ScrollMarginBlockEnd:
      return { kind: PropertyIdKind.ScrollMarginBlockEnd };
    case PropertyTablePropertyKind.ScrollMarginInlineStart:
      return { kind: PropertyIdKind.ScrollMarginInlineStart };
    case PropertyTablePropertyKind.ScrollMarginInlineEnd:
      return { kind: PropertyIdKind.ScrollMarginInlineEnd };
    case PropertyTablePropertyKind.ScrollMarginBlock:
      return { kind: PropertyIdKind.ScrollMarginBlock };
    case PropertyTablePropertyKind.ScrollMarginInline:
      return { kind: PropertyIdKind.ScrollMarginInline };
    case PropertyTablePropertyKind.ScrollMargin:
      return { kind: PropertyIdKind.ScrollMargin };
    case PropertyTablePropertyKind.ScrollPaddingTop:
      return { kind: PropertyIdKind.ScrollPaddingTop };
    case PropertyTablePropertyKind.ScrollPaddingBottom:
      return { kind: PropertyIdKind.ScrollPaddingBottom };
    case PropertyTablePropertyKind.ScrollPaddingLeft:
      return { kind: PropertyIdKind.ScrollPaddingLeft };
    case PropertyTablePropertyKind.ScrollPaddingRight:
      return { kind: PropertyIdKind.ScrollPaddingRight };
    case PropertyTablePropertyKind.ScrollPaddingBlockStart:
      return { kind: PropertyIdKind.ScrollPaddingBlockStart };
    case PropertyTablePropertyKind.ScrollPaddingBlockEnd:
      return { kind: PropertyIdKind.ScrollPaddingBlockEnd };
    case PropertyTablePropertyKind.ScrollPaddingInlineStart:
      return { kind: PropertyIdKind.ScrollPaddingInlineStart };
    case PropertyTablePropertyKind.ScrollPaddingInlineEnd:
      return { kind: PropertyIdKind.ScrollPaddingInlineEnd };
    case PropertyTablePropertyKind.ScrollPaddingBlock:
      return { kind: PropertyIdKind.ScrollPaddingBlock };
    case PropertyTablePropertyKind.ScrollPaddingInline:
      return { kind: PropertyIdKind.ScrollPaddingInline };
    case PropertyTablePropertyKind.ScrollPadding:
      return { kind: PropertyIdKind.ScrollPadding };
    case PropertyTablePropertyKind.FontWeight:
      return { kind: PropertyIdKind.FontWeight };
    case PropertyTablePropertyKind.FontSize:
      return { kind: PropertyIdKind.FontSize };
    case PropertyTablePropertyKind.FontStretch:
      return { kind: PropertyIdKind.FontStretch };
    case PropertyTablePropertyKind.FontFamily:
      return { kind: PropertyIdKind.FontFamily };
    case PropertyTablePropertyKind.FontStyle:
      return { kind: PropertyIdKind.FontStyle };
    case PropertyTablePropertyKind.FontVariantCaps:
      return { kind: PropertyIdKind.FontVariantCaps };
    case PropertyTablePropertyKind.LineHeight:
      return { kind: PropertyIdKind.LineHeight };
    case PropertyTablePropertyKind.Font:
      return { kind: PropertyIdKind.Font };
    case PropertyTablePropertyKind.TransitionProperty:
      return { kind: PropertyIdKind.TransitionProperty, value: self.value[1] };
    case PropertyTablePropertyKind.TransitionDuration:
      return { kind: PropertyIdKind.TransitionDuration, value: self.value[1] };
    case PropertyTablePropertyKind.TransitionDelay:
      return { kind: PropertyIdKind.TransitionDelay, value: self.value[1] };
    case PropertyTablePropertyKind.TransitionTimingFunction:
      return { kind: PropertyIdKind.TransitionTimingFunction, value: self.value[1] };
    case PropertyTablePropertyKind.Transition:
      return { kind: PropertyIdKind.Transition, value: self.value[1] };
    case PropertyTablePropertyKind.Animation:
      return { kind: PropertyIdKind.Animation, value: self.value[1] };
    case PropertyTablePropertyKind.AnimationName:
      return { kind: PropertyIdKind.AnimationName, value: self.value[1] };
    case PropertyTablePropertyKind.Transform:
      return { kind: PropertyIdKind.Transform, value: self.value[1] };
    case PropertyTablePropertyKind.TransformOrigin:
      return { kind: PropertyIdKind.TransformOrigin, value: self.value[1] };
    case PropertyTablePropertyKind.TransformStyle:
      return { kind: PropertyIdKind.TransformStyle, value: self.value[1] };
    case PropertyTablePropertyKind.TransformBox:
      return { kind: PropertyIdKind.TransformBox };
    case PropertyTablePropertyKind.BackfaceVisibility:
      return { kind: PropertyIdKind.BackfaceVisibility, value: self.value[1] };
    case PropertyTablePropertyKind.Perspective:
      return { kind: PropertyIdKind.Perspective, value: self.value[1] };
    case PropertyTablePropertyKind.PerspectiveOrigin:
      return { kind: PropertyIdKind.PerspectiveOrigin, value: self.value[1] };
    case PropertyTablePropertyKind.Translate:
      return { kind: PropertyIdKind.Translate };
    case PropertyTablePropertyKind.Rotate:
      return { kind: PropertyIdKind.Rotate };
    case PropertyTablePropertyKind.Scale:
      return { kind: PropertyIdKind.Scale };
    case PropertyTablePropertyKind.TextDecorationColor:
      return { kind: PropertyIdKind.TextDecorationColor, value: self.value[1] };
    case PropertyTablePropertyKind.TextEmphasisColor:
      return { kind: PropertyIdKind.TextEmphasisColor, value: self.value[1] };
    case PropertyTablePropertyKind.TextShadow:
      return { kind: PropertyIdKind.TextShadow };
    case PropertyTablePropertyKind.Direction:
      return { kind: PropertyIdKind.Direction };
    case PropertyTablePropertyKind.Composes:
      return { kind: PropertyIdKind.Composes };
    case PropertyTablePropertyKind.MaskImage:
      return { kind: PropertyIdKind.MaskImage, value: self.value[1] };
    case PropertyTablePropertyKind.MaskMode:
      return { kind: PropertyIdKind.MaskMode };
    case PropertyTablePropertyKind.MaskRepeat:
      return { kind: PropertyIdKind.MaskRepeat, value: self.value[1] };
    case PropertyTablePropertyKind.MaskPositionX:
      return { kind: PropertyIdKind.MaskPositionX };
    case PropertyTablePropertyKind.MaskPositionY:
      return { kind: PropertyIdKind.MaskPositionY };
    case PropertyTablePropertyKind.MaskPosition:
      return { kind: PropertyIdKind.MaskPosition, value: self.value[1] };
    case PropertyTablePropertyKind.MaskClip:
      return { kind: PropertyIdKind.MaskClip, value: self.value[1] };
    case PropertyTablePropertyKind.MaskOrigin:
      return { kind: PropertyIdKind.MaskOrigin, value: self.value[1] };
    case PropertyTablePropertyKind.MaskSize:
      return { kind: PropertyIdKind.MaskSize, value: self.value[1] };
    case PropertyTablePropertyKind.MaskComposite:
      return { kind: PropertyIdKind.MaskComposite };
    case PropertyTablePropertyKind.MaskType:
      return { kind: PropertyIdKind.MaskType };
    case PropertyTablePropertyKind.Mask:
      return { kind: PropertyIdKind.Mask, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBorderSource:
      return { kind: PropertyIdKind.MaskBorderSource };
    case PropertyTablePropertyKind.MaskBorderMode:
      return { kind: PropertyIdKind.MaskBorderMode };
    case PropertyTablePropertyKind.MaskBorderSlice:
      return { kind: PropertyIdKind.MaskBorderSlice };
    case PropertyTablePropertyKind.MaskBorderWidth:
      return { kind: PropertyIdKind.MaskBorderWidth };
    case PropertyTablePropertyKind.MaskBorderOutset:
      return { kind: PropertyIdKind.MaskBorderOutset };
    case PropertyTablePropertyKind.MaskBorderRepeat:
      return { kind: PropertyIdKind.MaskBorderRepeat };
    case PropertyTablePropertyKind.MaskBorder:
      return { kind: PropertyIdKind.MaskBorder };
    case PropertyTablePropertyKind.WebKitMaskComposite:
      return { kind: PropertyIdKind.WebKitMaskComposite };
    case PropertyTablePropertyKind.MaskSourceType:
      return { kind: PropertyIdKind.MaskSourceType, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImage:
      return { kind: PropertyIdKind.MaskBoxImage, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImageSource:
      return { kind: PropertyIdKind.MaskBoxImageSource, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImageSlice:
      return { kind: PropertyIdKind.MaskBoxImageSlice, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImageWidth:
      return { kind: PropertyIdKind.MaskBoxImageWidth, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImageOutset:
      return { kind: PropertyIdKind.MaskBoxImageOutset, value: self.value[1] };
    case PropertyTablePropertyKind.MaskBoxImageRepeat:
      return { kind: PropertyIdKind.MaskBoxImageRepeat, value: self.value[1] };
    case PropertyTablePropertyKind.ColorScheme:
      return { kind: PropertyIdKind.ColorScheme };
    case PropertyTablePropertyKind.ViewTransitionName:
      return { kind: PropertyIdKind.ViewTransitionName };
    case PropertyTablePropertyKind.ViewTransitionClass:
      return { kind: PropertyIdKind.ViewTransitionClass };
    case PropertyTablePropertyKind.ViewTransitionGroup:
      return { kind: PropertyIdKind.ViewTransitionGroup };
    case PropertyTablePropertyKind.All:
      return { kind: PropertyIdKind.All };
    case PropertyTablePropertyKind.Unparsed:
      return self.value.propertyId;
    case PropertyTablePropertyKind.Custom:
      return { kind: PropertyIdKind.Custom, value: self.value.name };
  }
}

function propertyValueToCss(self: PropertyTableProperty, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case PropertyTablePropertyKind.BackgroundColor:
      return genericsToCss<CssColor>(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BackgroundImage:
      return genericsToCss<Pinned<Vec<Image>>>(self.value, dest, smallListToCss_Image12);
    case PropertyTablePropertyKind.BackgroundPositionX: {
      const v = self.value;
      return genericsToCss<Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>>(
        v,
        dest,
        smallListToCss_PositionComponentHorizontalPositionKeyword12,
      );
    }
    case PropertyTablePropertyKind.BackgroundPositionY: {
      const v = self.value;
      return genericsToCss<Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>>(
        v,
        dest,
        smallListToCss_PositionComponentVerticalPositionKeyword12,
      );
    }
    case PropertyTablePropertyKind.BackgroundPosition:
      return genericsToCss<Pinned<Vec<BackgroundPosition>>>(self.value, dest, smallListToCss_BackgroundPosition12);
    case PropertyTablePropertyKind.BackgroundSize:
      return genericsToCss<Pinned<Vec<BackgroundSize>>>(self.value, dest, smallListToCss_BackgroundSize12);
    case PropertyTablePropertyKind.BackgroundRepeat:
      return genericsToCss<Pinned<Vec<BackgroundRepeat>>>(self.value, dest, smallListToCss_BackgroundRepeat12);
    case PropertyTablePropertyKind.BackgroundAttachment:
      return genericsToCss<Pinned<Vec<BackgroundAttachment>>>(self.value, dest, smallListToCss_BackgroundAttachment12);
    case PropertyTablePropertyKind.BackgroundClip:
      return genericsToCss<Pinned<Vec<BackgroundClip>>>(self.value[0], dest, smallListToCss_BackgroundClip12);
    case PropertyTablePropertyKind.BackgroundOrigin:
      return genericsToCss<Pinned<Vec<BackgroundOrigin>>>(self.value, dest, smallListToCss_BackgroundOrigin12);
    case PropertyTablePropertyKind.Background:
      return genericsToCss<Pinned<Records<Background>>>(self.value, dest, smallListToCss_Background12);
    case PropertyTablePropertyKind.BoxShadow:
      return genericsToCss<Pinned<Records<BoxShadow>>>(self.value[0], dest, smallListToCss_BoxShadow12);
    case PropertyTablePropertyKind.Opacity:
      return genericsToCss(self.value, dest, alphaValueToCss);
    case PropertyTablePropertyKind.Color:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.Display:
      return genericsToCss(self.value, dest, displayToCss);
    case PropertyTablePropertyKind.Visibility:
      return genericsToCss(self.value, dest, visibilityToCss);
    case PropertyTablePropertyKind.Width:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.Height:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MinWidth:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MinHeight:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MaxWidth:
      return genericsToCss(self.value, dest, maxSizeToCss);
    case PropertyTablePropertyKind.MaxHeight:
      return genericsToCss(self.value, dest, maxSizeToCss);
    case PropertyTablePropertyKind.BlockSize:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.InlineSize:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MinBlockSize:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MinInlineSize:
      return genericsToCss(self.value, dest, sizeToCss);
    case PropertyTablePropertyKind.MaxBlockSize:
      return genericsToCss(self.value, dest, maxSizeToCss);
    case PropertyTablePropertyKind.MaxInlineSize:
      return genericsToCss(self.value, dest, maxSizeToCss);
    case PropertyTablePropertyKind.BoxSizing:
      return genericsToCss(self.value[0], dest, boxSizingToCss);
    case PropertyTablePropertyKind.AspectRatio:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Overflow:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.OverflowX:
      return genericsToCss(self.value, dest, overflowKeywordToCssToCss);
    case PropertyTablePropertyKind.OverflowY:
      return genericsToCss(self.value, dest, overflowKeywordToCssToCss);
    case PropertyTablePropertyKind.TextOverflow:
      return genericsToCss(self.value[0], dest, textOverflowToCss);
    case PropertyTablePropertyKind.Position:
      return genericsToCss(self.value, dest, positionToCss);
    case PropertyTablePropertyKind.Top:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.Bottom:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.Left:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.Right:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.InsetBlockStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.InsetBlockEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.InsetInlineStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.InsetInlineEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.InsetBlock:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.InsetInline:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Inset:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderSpacing:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderTopColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderBottomColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderLeftColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderRightColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderBlockStartColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderBlockEndColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderInlineStartColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderInlineEndColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.BorderTopStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderBottomStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderLeftStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderRightStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderBlockStartStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderBlockEndStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderInlineStartStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderInlineEndStyle:
      return genericsToCss(self.value, dest, lineStyleToCssToCss);
    case PropertyTablePropertyKind.BorderTopWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderBottomWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderLeftWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderRightWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderBlockStartWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderBlockEndWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderInlineStartWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderInlineEndWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.BorderTopLeftRadius:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderTopRightRadius:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderBottomLeftRadius:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderBottomRightRadius:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderStartStartRadius:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderStartEndRadius:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderEndStartRadius:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderEndEndRadius:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderRadius:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderImageSource:
      return genericsToCss(self.value, dest, imageToCss);
    case PropertyTablePropertyKind.BorderImageOutset:
      return genericsToCss(self.value, dest, rectToCssToCss_LengthOrNumber);
    case PropertyTablePropertyKind.BorderImageRepeat:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderImageWidth:
      return genericsToCss(self.value, dest, rectToCssToCss_BorderImageSideWidth);
    case PropertyTablePropertyKind.BorderImageSlice:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderImage:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderColor:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderStyle:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderWidth:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderBlockColor:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderBlockStyle:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderBlockWidth:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderInlineColor:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderInlineStyle:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BorderInlineWidth:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Border:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle10);
    case PropertyTablePropertyKind.BorderTop:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle0);
    case PropertyTablePropertyKind.BorderBottom:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle2);
    case PropertyTablePropertyKind.BorderLeft:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle3);
    case PropertyTablePropertyKind.BorderRight:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle1);
    case PropertyTablePropertyKind.BorderBlock:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle8);
    case PropertyTablePropertyKind.BorderBlockStart:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle4);
    case PropertyTablePropertyKind.BorderBlockEnd:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle5);
    case PropertyTablePropertyKind.BorderInline:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle9);
    case PropertyTablePropertyKind.BorderInlineStart:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle6);
    case PropertyTablePropertyKind.BorderInlineEnd:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_LineStyle7);
    case PropertyTablePropertyKind.Outline:
      return genericsToCss(self.value, dest, genericBorderToCssToCss_OutlineStyle11);
    case PropertyTablePropertyKind.OutlineColor:
      return genericsToCss(self.value, dest, cssColorToCssToCss);
    case PropertyTablePropertyKind.OutlineStyle:
      return genericsToCss(self.value, dest, outlineStyleToCss);
    case PropertyTablePropertyKind.OutlineWidth:
      return genericsToCss(self.value, dest, borderSideWidthToCssToCss);
    case PropertyTablePropertyKind.FlexDirection:
      return genericsToCss(self.value[0], dest, flexDirectionToCssToCss);
    case PropertyTablePropertyKind.FlexWrap:
      return genericsToCss(self.value[0], dest, flexWrapToCssToCss);
    case PropertyTablePropertyKind.FlexFlow:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.FlexGrow:
      return genericsToCss(self.value[0], dest, f32ToCss);
    case PropertyTablePropertyKind.FlexShrink:
      return genericsToCss(self.value[0], dest, f32ToCss);
    case PropertyTablePropertyKind.FlexBasis:
      return genericsToCss(self.value[0], dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.Flex:
      return genericsToCss(self.value[0], dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Order:
      return genericsToCss<i32>(self.value[0], dest, i32ToCss);
    case PropertyTablePropertyKind.AlignContent:
      return genericsToCss(self.value[0], dest, alignContentToCssToCss);
    case PropertyTablePropertyKind.JustifyContent:
      return genericsToCss(self.value[0], dest, justifyContentToCss);
    case PropertyTablePropertyKind.PlaceContent:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.AlignSelf:
      return genericsToCss(self.value[0], dest, alignSelfToCssToCss);
    case PropertyTablePropertyKind.JustifySelf:
      return genericsToCss(self.value, dest, justifySelfToCss);
    case PropertyTablePropertyKind.PlaceSelf:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.AlignItems:
      return genericsToCss(self.value[0], dest, alignItemsToCssToCss);
    case PropertyTablePropertyKind.JustifyItems:
      return genericsToCss(self.value, dest, justifyItemsToCss);
    case PropertyTablePropertyKind.PlaceItems:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.RowGap:
      return genericsToCss(self.value, dest, gapValueToCssToCss);
    case PropertyTablePropertyKind.ColumnGap:
      return genericsToCss(self.value, dest, gapValueToCssToCss);
    case PropertyTablePropertyKind.Gap:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.BoxOrient:
      return genericsToCss(self.value[0], dest, boxOrientToCss);
    case PropertyTablePropertyKind.BoxDirection:
      return genericsToCss(self.value[0], dest, boxDirectionToCss);
    case PropertyTablePropertyKind.BoxOrdinalGroup:
      return genericsToCss<i32>(self.value[0], dest, i32ToCss);
    case PropertyTablePropertyKind.BoxAlign:
      return genericsToCss(self.value[0], dest, boxAlignToCss);
    case PropertyTablePropertyKind.BoxFlex:
      return genericsToCss(self.value[0], dest, f32ToCss);
    case PropertyTablePropertyKind.BoxFlexGroup:
      return genericsToCss<i32>(self.value[0], dest, i32ToCss);
    case PropertyTablePropertyKind.BoxPack:
      return genericsToCss(self.value[0], dest, boxPackToCss);
    case PropertyTablePropertyKind.BoxLines:
      return genericsToCss(self.value[0], dest, boxLinesToCss);
    case PropertyTablePropertyKind.FlexPack:
      return genericsToCss(self.value[0], dest, flexPackToCss);
    case PropertyTablePropertyKind.FlexOrder:
      return genericsToCss<i32>(self.value[0], dest, i32ToCss);
    case PropertyTablePropertyKind.FlexAlign:
      return genericsToCss(self.value[0], dest, boxAlignToCss);
    case PropertyTablePropertyKind.FlexItemAlign:
      return genericsToCss(self.value[0], dest, flexItemAlignToCss);
    case PropertyTablePropertyKind.FlexLinePack:
      return genericsToCss(self.value[0], dest, flexLinePackToCss);
    case PropertyTablePropertyKind.FlexPositive:
      return genericsToCss(self.value[0], dest, f32ToCss);
    case PropertyTablePropertyKind.FlexNegative:
      return genericsToCss(self.value[0], dest, f32ToCss);
    case PropertyTablePropertyKind.FlexPreferredSize:
      return genericsToCss(self.value[0], dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginTop:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginBottom:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginLeft:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginRight:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginBlockStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginBlockEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginInlineStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginInlineEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.MarginBlock:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.MarginInline:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Margin:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.PaddingTop:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingBottom:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingLeft:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingRight:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingBlockStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingBlockEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingInlineStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingInlineEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.PaddingBlock:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.PaddingInline:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.Padding:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.ScrollMarginTop:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginBottom:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginLeft:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginRight:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginBlockStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginBlockEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginInlineStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginInlineEnd:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollMarginBlock:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.ScrollMarginInline:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.ScrollMargin:
      return genericsToCss(self.value, dest, ownToCssPrinter);
    case PropertyTablePropertyKind.ScrollPaddingTop:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollPaddingBottom:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollPaddingLeft:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollPaddingRight:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollPaddingBlockStart:
      return genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
    case PropertyTablePropertyKind.ScrollPaddingBlockEnd: {
      const result = genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ScrollPaddingInlineStart: {
      const result = genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ScrollPaddingInlineEnd: {
      const result = genericsToCss(self.value, dest, lengthPercentageOrAutoToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ScrollPaddingBlock: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ScrollPaddingInline: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ScrollPadding: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontWeight: {
      const result = genericsToCss(self.value, dest, fontWeightToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontSize: {
      const result = genericsToCss(self.value, dest, fontSizeToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontStretch: {
      const result = genericsToCss(self.value, dest, fontStretchToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontFamily: {
      const result = genericsToCss(self.value, dest, vecToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontStyle: {
      const result = genericsToCss(self.value, dest, fontStyleToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.FontVariantCaps: {
      const result = genericsToCss(self.value, dest, fontVariantCapsToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.LineHeight: {
      const result = genericsToCss(self.value, dest, lineHeightToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Font: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransitionProperty: {
      const result = genericsToCss<Pinned<Vec<PropertyId>>>(self.value[0], dest, smallListToCss_PropertyId12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransitionDuration: {
      const result = genericsToCss<Pinned<Vec<Time>>>(self.value[0], dest, smallListToCss_Time12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransitionDelay: {
      const result = genericsToCss<Pinned<Vec<Time>>>(self.value[0], dest, smallListToCss_Time12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransitionTimingFunction: {
      const result = genericsToCss<Pinned<Vec<EasingFunction>>>(self.value[0], dest, smallListToCss_EasingFunction12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Transition: {
      const result = genericsToCss<Pinned<Vec<Transition>>>(self.value[0], dest, smallListToCss_Transition12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Animation: {
      const result = genericsToCss<Pinned<Records<Animation>>>(self.value[0], dest, smallListToCss_Animation12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.AnimationName: {
      const result = genericsToCss<Pinned<Vec<AnimationName>>>(self.value[0], dest, smallListToCss_AnimationName12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Transform: {
      const result = genericsToCss(self.value[0], dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransformOrigin: {
      const result = genericsToCss(self.value[0], dest, positionToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransformStyle: {
      const result = genericsToCss(self.value[0], dest, transformStyleToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TransformBox: {
      const result = genericsToCss(self.value, dest, transformBoxToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.BackfaceVisibility: {
      const result = genericsToCss(self.value[0], dest, backfaceVisibilityToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Perspective: {
      const result = genericsToCss(self.value[0], dest, perspectiveToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.PerspectiveOrigin: {
      const result = genericsToCss(self.value[0], dest, positionToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Translate: {
      const result = genericsToCss(self.value, dest, translateToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Rotate: {
      const result = genericsToCss(self.value, dest, rotateToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Scale: {
      const result = genericsToCss(self.value, dest, scaleToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TextDecorationColor: {
      const result = genericsToCss(self.value[0], dest, cssColorToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TextEmphasisColor: {
      const result = genericsToCss<CssColor>(self.value[0], dest, cssColorToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.TextShadow: {
      const result = genericsToCss<Pinned<Vec<TextShadow>>>(self.value, dest, smallListToCss_TextShadow12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Direction: {
      const result = genericsToCss(self.value, dest, directionToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Composes: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskImage: {
      const result = genericsToCss(self.value[0], dest, smallListToCss_Image12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskMode: {
      const result = genericsToCss<Pinned<Vec<MaskMode>>>(self.value, dest, smallListToCss_MaskMode12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskRepeat: {
      const result = genericsToCss(self.value[0], dest, smallListToCss_BackgroundRepeat12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskPositionX: {
      const v = self.value;
      const result = genericsToCss(v, dest, smallListToCss_PositionComponentHorizontalPositionKeyword12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskPositionY: {
      const v = self.value;
      const result = genericsToCss(v, dest, smallListToCss_PositionComponentVerticalPositionKeyword12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskPosition: {
      const result = genericsToCss<Pinned<Vec<Position>>>(self.value[0], dest, smallListToCss_PropertiesPositionPosition12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskClip: {
      const result = genericsToCss<Pinned<Vec<MaskClip>>>(self.value[0], dest, smallListToCss_MaskClip12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskOrigin: {
      const result = genericsToCss<Pinned<Vec<GeometryBox>>>(self.value[0], dest, smallListToCss_GeometryBox12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskSize: {
      const result = genericsToCss(self.value[0], dest, smallListToCss_BackgroundSize12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskComposite: {
      const result = genericsToCss<Pinned<Vec<MaskComposite>>>(self.value, dest, smallListToCss_MaskComposite12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskType: {
      const result = genericsToCss<MaskType>(self.value, dest, maskTypeToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Mask: {
      const result = genericsToCss<Pinned<Records<Mask>>>(self.value[0], dest, smallListToCss_Mask12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderSource: {
      const result = genericsToCss(self.value, dest, imageToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderMode: {
      const result = genericsToCss(self.value, dest, maskBorderModeToCssToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderSlice: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderWidth: {
      const result = genericsToCss(self.value, dest, rectToCssToCss_BorderImageSideWidth);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderOutset: {
      const result = genericsToCss(self.value, dest, rectToCssToCss_LengthOrNumber);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorderRepeat: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBorder: {
      const result = genericsToCss(self.value, dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.WebKitMaskComposite: {
      const result = genericsToCss<Pinned<Vec<WebKitMaskComposite>>>(self.value, dest, smallListToCss_WebKitMaskComposite12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskSourceType: {
      const result = genericsToCss<Pinned<Vec<WebKitMaskSourceType>>>(self.value[0], dest, smallListToCss_WebKitMaskSourceType12);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImage: {
      const result = genericsToCss(self.value[0], dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImageSource: {
      const result = genericsToCss(self.value[0], dest, imageToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImageSlice: {
      const result = genericsToCss(self.value[0], dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImageWidth: {
      const result = genericsToCss(self.value[0], dest, rectToCssToCss_BorderImageSideWidth);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImageOutset: {
      const result = genericsToCss(self.value[0], dest, rectToCssToCss_LengthOrNumber);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.MaskBoxImageRepeat: {
      const result = genericsToCss(self.value[0], dest, ownToCssPrinter);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ColorScheme: {
      const result = genericsToCss<ColorScheme>(self.value, dest, colorSchemeToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ViewTransitionName: {
      const result = genericsToCss(self.value, dest, viewTransitionNameToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ViewTransitionClass: {
      const result = genericsToCss(self.value, dest, noneOrCustomIdentListToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.ViewTransitionGroup: {
      const result = genericsToCss(self.value, dest, viewTransitionGroupToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.All: {
      const result = genericsToCss(self.value, dest, cssWideKeywordToCss);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Unparsed: {
      const result = self.value.value.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
    case PropertyTablePropertyKind.Custom: {
      const result = self.value.value.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      return true;
    }
  }
}

export function propertyParse(propertyId: PropertyId, input: Pinned<Parser>, options: Pinned<ParserOptions>): PropertyTableProperty {
  const state = input.state();
  switch (propertyId.kind) {
    case PropertyIdKind.Composes: {
      if (parserOptsCssModules(input.flags)) {
        // In a module a bad value is an error.
        return { kind: PropertyTablePropertyKind.Composes, value: genericsParseWithOptions(input, options) };
      }
      const v = leaveUnparsed(input, options);
      if (v !== null) return { kind: PropertyTablePropertyKind.Composes, value: v };
      break;
    }
    case PropertyIdKind.BackgroundColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundColor, value: v };
      break;
    }
    case PropertyIdKind.BackgroundImage: {
      const v = parseValue2<Pinned<Vec<Image>>>(input, options, smallListParseWithOptions_Image12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundImage, value: v };
      break;
    }
    case PropertyIdKind.BackgroundPositionX: {
      const v = parseValue2<Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>>(
        input,
        options,
        smallListParseWithOptions_PositionComponentHorizontalPositionKeyword12,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundPositionX, value: v };
      break;
    }
    case PropertyIdKind.BackgroundPositionY: {
      const v = parseValue2<Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>>(
        input,
        options,
        smallListParseWithOptions_PositionComponentVerticalPositionKeyword12,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundPositionY, value: v };
      break;
    }
    case PropertyIdKind.BackgroundPosition: {
      const v = parseValue2<Pinned<Vec<BackgroundPosition>>>(input, options, smallListParseWithOptions_BackgroundPosition12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundPosition, value: v };
      break;
    }
    case PropertyIdKind.BackgroundSize: {
      const v = parseValue2<Pinned<Vec<BackgroundSize>>>(input, options, smallListParseWithOptions_BackgroundSize12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundSize, value: v };
      break;
    }
    case PropertyIdKind.BackgroundRepeat: {
      const v = parseValue2<Pinned<Vec<BackgroundRepeat>>>(input, options, smallListParseWithOptions_BackgroundRepeat12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundRepeat, value: v };
      break;
    }
    case PropertyIdKind.BackgroundAttachment: {
      const v = parseValue2<Pinned<Vec<BackgroundAttachment>>>(input, options, smallListParseWithOptions_BackgroundAttachment12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundAttachment, value: v };
      break;
    }
    case PropertyIdKind.BackgroundClip: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<BackgroundClip>>>(input, options, smallListParseWithOptions_BackgroundClip12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundClip, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BackgroundOrigin: {
      const v = parseValue2<Pinned<Vec<BackgroundOrigin>>>(input, options, smallListParseWithOptions_BackgroundOrigin12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackgroundOrigin, value: v };
      break;
    }
    case PropertyIdKind.Background: {
      const v = parseValue2<Pinned<Records<Background>>>(input, options, smallListParseWithOptions_Background12);
      if (v !== null) return { kind: PropertyTablePropertyKind.Background, value: v };
      break;
    }
    case PropertyIdKind.BoxShadow: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Records<BoxShadow>>>(input, options, smallListParseWithOptions_BoxShadow12);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxShadow, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Opacity: {
      const v = parseValue<AlphaValue>(input, options, alphaValueParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Opacity, value: v };
      break;
    }
    case PropertyIdKind.Color: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Color, value: v };
      break;
    }
    case PropertyIdKind.Display: {
      const v = parseValue<Display>(input, options, displayParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Display, value: v };
      break;
    }
    case PropertyIdKind.Visibility: {
      const v = parseValue<Visibility>(input, options, visibilityParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Visibility, value: v };
      break;
    }
    case PropertyIdKind.Width: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Width, value: v };
      break;
    }
    case PropertyIdKind.Height: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Height, value: v };
      break;
    }
    case PropertyIdKind.MinWidth: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MinWidth, value: v };
      break;
    }
    case PropertyIdKind.MinHeight: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MinHeight, value: v };
      break;
    }
    case PropertyIdKind.MaxWidth: {
      const v = parseValue<MaxSize>(input, options, maxSizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaxWidth, value: v };
      break;
    }
    case PropertyIdKind.MaxHeight: {
      const v = parseValue<MaxSize>(input, options, maxSizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaxHeight, value: v };
      break;
    }
    case PropertyIdKind.BlockSize: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BlockSize, value: v };
      break;
    }
    case PropertyIdKind.InlineSize: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InlineSize, value: v };
      break;
    }
    case PropertyIdKind.MinBlockSize: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MinBlockSize, value: v };
      break;
    }
    case PropertyIdKind.MinInlineSize: {
      const v = parseValue<Size>(input, options, sizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MinInlineSize, value: v };
      break;
    }
    case PropertyIdKind.MaxBlockSize: {
      const v = parseValue<MaxSize>(input, options, maxSizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaxBlockSize, value: v };
      break;
    }
    case PropertyIdKind.MaxInlineSize: {
      const v = parseValue<MaxSize>(input, options, maxSizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaxInlineSize, value: v };
      break;
    }
    case PropertyIdKind.BoxSizing: {
      const prefix = propertyId.value;
      const v = parseValue<BoxSizing>(input, options, boxSizingParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxSizing, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.AspectRatio: {
      const v = parseValue<AspectRatio>(input, options, AspectRatio.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.AspectRatio, value: v };
      break;
    }
    case PropertyIdKind.Overflow: {
      const v = parseValue<Overflow>(input, options, Overflow.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Overflow, value: v };
      break;
    }
    case PropertyIdKind.OverflowX: {
      const v = parseValue<OverflowKeyword>(input, options, overflowKeywordParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.OverflowX, value: v };
      break;
    }
    case PropertyIdKind.OverflowY: {
      const v = parseValue<OverflowKeyword>(input, options, overflowKeywordParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.OverflowY, value: v };
      break;
    }
    case PropertyIdKind.TextOverflow: {
      const prefix = propertyId.value;
      const v = parseValue<TextOverflow>(input, options, textOverflowParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TextOverflow, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Position: {
      const v = parseValue<Position>(input, options, positionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Position, value: v };
      break;
    }
    case PropertyIdKind.Top: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Top, value: v };
      break;
    }
    case PropertyIdKind.Bottom: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Bottom, value: v };
      break;
    }
    case PropertyIdKind.Left: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Left, value: v };
      break;
    }
    case PropertyIdKind.Right: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Right, value: v };
      break;
    }
    case PropertyIdKind.InsetBlockStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetBlockStart, value: v };
      break;
    }
    case PropertyIdKind.InsetBlockEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.InsetInlineStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetInlineStart, value: v };
      break;
    }
    case PropertyIdKind.InsetInlineEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.InsetBlock: {
      const v = parseValue<InsetBlock>(input, options, InsetBlock.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetBlock, value: v };
      break;
    }
    case PropertyIdKind.InsetInline: {
      const v = parseValue<InsetInline>(input, options, InsetInline.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.InsetInline, value: v };
      break;
    }
    case PropertyIdKind.Inset: {
      const v = parseValue<Inset>(input, options, Inset.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Inset, value: v };
      break;
    }
    case PropertyIdKind.BorderSpacing: {
      const v = parseValue<Size2D<Length, typeof OfLength2>>(input, options, Size2D.parseWithOptions_2);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderSpacing, value: v };
      break;
    }
    case PropertyIdKind.BorderTopColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTopColor, value: v };
      break;
    }
    case PropertyIdKind.BorderBottomColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottomColor, value: v };
      break;
    }
    case PropertyIdKind.BorderLeftColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderLeftColor, value: v };
      break;
    }
    case PropertyIdKind.BorderRightColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderRightColor, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockStartColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockStartColor, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockEndColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockEndColor, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineStartColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineStartColor, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineEndColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineEndColor, value: v };
      break;
    }
    case PropertyIdKind.BorderTopStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTopStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderBottomStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottomStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderLeftStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderLeftStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderRightStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderRightStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockStartStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockStartStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockEndStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockEndStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineStartStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineStartStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineEndStyle: {
      const v = parseValue<LineStyle>(input, options, lineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineEndStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderTopWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTopWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderBottomWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottomWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderLeftWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderLeftWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderRightWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderRightWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockStartWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockStartWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockEndWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockEndWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineStartWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineStartWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineEndWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineEndWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderTopLeftRadius: {
      const prefix = propertyId.value;
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTopLeftRadius, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderTopRightRadius: {
      const prefix = propertyId.value;
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTopRightRadius, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderBottomLeftRadius: {
      const prefix = propertyId.value;
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottomLeftRadius, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderBottomRightRadius: {
      const prefix = propertyId.value;
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottomRightRadius, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderStartStartRadius: {
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderStartStartRadius, value: v };
      break;
    }
    case PropertyIdKind.BorderStartEndRadius: {
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderStartEndRadius, value: v };
      break;
    }
    case PropertyIdKind.BorderEndStartRadius: {
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderEndStartRadius, value: v };
      break;
    }
    case PropertyIdKind.BorderEndEndRadius: {
      const v = parseNonNegative<Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, typeof Size2D>(
        input,
        options,
        Size2D,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderEndEndRadius, value: v };
      break;
    }
    case PropertyIdKind.BorderRadius: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<BorderRadius>>(input, options, BorderRadius.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderRadius, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderImageSource: {
      const v = parseValue<Image>(input, options, imageParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImageSource, value: v };
      break;
    }
    case PropertyIdKind.BorderImageOutset: {
      const v = parseValue<Rect2<LengthOrNumber>>(input, options, Rect2.parseWithOptions_2);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImageOutset, value: v };
      break;
    }
    case PropertyIdKind.BorderImageRepeat: {
      const v = parseValue<BorderImageRepeat>(input, options, BorderImageRepeat.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImageRepeat, value: v };
      break;
    }
    case PropertyIdKind.BorderImageWidth: {
      const v = parseValue<Rect2<BorderImageSideWidth>>(input, options, Rect2.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImageWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderImageSlice: {
      const v = parseValue<BorderImageSlice>(input, options, BorderImageSlice.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImageSlice, value: v };
      break;
    }
    case PropertyIdKind.BorderImage: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<BorderImage>>(input, options, BorderImage.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderImage, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BorderColor: {
      const v = parseValue2<Pinned<BorderColor>>(input, options, BorderColor.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderColor, value: v };
      break;
    }
    case PropertyIdKind.BorderStyle: {
      const v = parseValue<BorderStyle>(input, options, BorderStyle.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderWidth: {
      const v = parseNonNegative<BorderWidth, typeof BorderWidth>(input, options, BorderWidth);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockColor: {
      const v = parseValue<BorderBlockColor>(input, options, BorderBlockColor.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockColor, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockStyle: {
      const v = parseValue<BorderBlockStyle>(input, options, BorderBlockStyle.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockWidth: {
      const v = parseNonNegative<BorderBlockWidth, typeof BorderBlockWidth>(input, options, BorderBlockWidth);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockWidth, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineColor: {
      const v = parseValue<BorderInlineColor>(input, options, BorderInlineColor.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineColor, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineStyle: {
      const v = parseValue<BorderInlineStyle>(input, options, BorderInlineStyle.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineStyle, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineWidth: {
      const v = parseNonNegative<BorderInlineWidth, typeof BorderInlineWidth>(input, options, BorderInlineWidth);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineWidth, value: v };
      break;
    }
    case PropertyIdKind.Border: {
      const v = parseValue<GenericBorder<LineStyle, 10>>(input, options, genericBorderParseWithOptions_LineStyle10);
      if (v !== null) return { kind: PropertyTablePropertyKind.Border, value: v };
      break;
    }
    case PropertyIdKind.BorderTop: {
      const v = parseValue<GenericBorder<LineStyle, 0>>(input, options, genericBorderParseWithOptions_LineStyle0);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderTop, value: v };
      break;
    }
    case PropertyIdKind.BorderBottom: {
      const v = parseValue<GenericBorder<LineStyle, 2>>(input, options, genericBorderParseWithOptions_LineStyle2);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBottom, value: v };
      break;
    }
    case PropertyIdKind.BorderLeft: {
      const v = parseValue<GenericBorder<LineStyle, 3>>(input, options, genericBorderParseWithOptions_LineStyle3);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderLeft, value: v };
      break;
    }
    case PropertyIdKind.BorderRight: {
      const v = parseValue<GenericBorder<LineStyle, 1>>(input, options, genericBorderParseWithOptions_LineStyle1);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderRight, value: v };
      break;
    }
    case PropertyIdKind.BorderBlock: {
      const v = parseValue<GenericBorder<LineStyle, 8>>(input, options, genericBorderParseWithOptions_LineStyle8);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlock, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockStart: {
      const v = parseValue<GenericBorder<LineStyle, 4>>(input, options, genericBorderParseWithOptions_LineStyle4);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockStart, value: v };
      break;
    }
    case PropertyIdKind.BorderBlockEnd: {
      const v = parseValue<GenericBorder<LineStyle, 5>>(input, options, genericBorderParseWithOptions_LineStyle5);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.BorderInline: {
      const v = parseValue<GenericBorder<LineStyle, 9>>(input, options, genericBorderParseWithOptions_LineStyle9);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInline, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineStart: {
      const v = parseValue<GenericBorder<LineStyle, 6>>(input, options, genericBorderParseWithOptions_LineStyle6);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineStart, value: v };
      break;
    }
    case PropertyIdKind.BorderInlineEnd: {
      const v = parseValue<GenericBorder<LineStyle, 7>>(input, options, genericBorderParseWithOptions_LineStyle7);
      if (v !== null) return { kind: PropertyTablePropertyKind.BorderInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.Outline: {
      const v = parseValue<GenericBorder<OutlineStyle, 11>>(input, options, genericBorderParseWithOptions_OutlineStyle11);
      if (v !== null) return { kind: PropertyTablePropertyKind.Outline, value: v };
      break;
    }
    case PropertyIdKind.OutlineColor: {
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.OutlineColor, value: v };
      break;
    }
    case PropertyIdKind.OutlineStyle: {
      const v = parseValue<OutlineStyle>(input, options, outlineStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.OutlineStyle, value: v };
      break;
    }
    case PropertyIdKind.OutlineWidth: {
      const v = parseNonNegative2<BorderSideWidth>(input, options, borderSideWidthParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.OutlineWidth, value: v };
      break;
    }
    case PropertyIdKind.FlexDirection: {
      const prefix = propertyId.value;
      const v = parseValue<FlexDirection>(input, options, flexDirectionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexDirection, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexWrap: {
      const prefix = propertyId.value;
      const v = parseValue<FlexWrap>(input, options, flexWrapParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexWrap, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexFlow: {
      const prefix = propertyId.value;
      const v = parseValue<FlexFlow>(input, options, FlexFlow.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexFlow, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexGrow: {
      const prefix = propertyId.value;
      const v = parseValue<f32>(input, options, f32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexGrow, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexShrink: {
      const prefix = propertyId.value;
      const v = parseValue<f32>(input, options, f32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexShrink, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexBasis: {
      const prefix = propertyId.value;
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexBasis, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Flex: {
      const prefix = propertyId.value;
      const v = parseNonNegative<Flex, typeof Flex>(input, options, Flex);
      if (v !== null) return { kind: PropertyTablePropertyKind.Flex, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Order: {
      const prefix = propertyId.value;
      const v = parseValue<i32>(input, options, i32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Order, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.AlignContent: {
      const prefix = propertyId.value;
      const v = parseValue<AlignContent>(input, options, alignContentParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.AlignContent, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.JustifyContent: {
      const prefix = propertyId.value;
      const v = parseValue<JustifyContent>(input, options, justifyContentParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.JustifyContent, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.PlaceContent: {
      const v = parseValue<PlaceContent>(input, options, PlaceContent.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PlaceContent, value: v };
      break;
    }
    case PropertyIdKind.AlignSelf: {
      const prefix = propertyId.value;
      const v = parseValue<AlignSelf>(input, options, alignSelfParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.AlignSelf, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.JustifySelf: {
      const v = parseValue<JustifySelf>(input, options, justifySelfParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.JustifySelf, value: v };
      break;
    }
    case PropertyIdKind.PlaceSelf: {
      const v = parseValue<PlaceSelf>(input, options, PlaceSelf.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PlaceSelf, value: v };
      break;
    }
    case PropertyIdKind.AlignItems: {
      const prefix = propertyId.value;
      const v = parseValue<AlignItems>(input, options, alignItemsParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.AlignItems, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.JustifyItems: {
      const v = parseValue<JustifyItems>(input, options, justifyItemsParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.JustifyItems, value: v };
      break;
    }
    case PropertyIdKind.PlaceItems: {
      const v = parseValue<PlaceItems>(input, options, PlaceItems.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PlaceItems, value: v };
      break;
    }
    case PropertyIdKind.RowGap: {
      const v = parseNonNegative2<GapValue>(input, options, gapValueParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.RowGap, value: v };
      break;
    }
    case PropertyIdKind.ColumnGap: {
      const v = parseNonNegative2<GapValue>(input, options, gapValueParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ColumnGap, value: v };
      break;
    }
    case PropertyIdKind.Gap: {
      const v = parseNonNegative<Gap, typeof Gap>(input, options, Gap);
      if (v !== null) return { kind: PropertyTablePropertyKind.Gap, value: v };
      break;
    }
    case PropertyIdKind.BoxOrient: {
      const prefix = propertyId.value;
      const v = parseValue<BoxOrient>(input, options, boxOrientParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxOrient, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxDirection: {
      const prefix = propertyId.value;
      const v = parseValue<BoxDirection>(input, options, boxDirectionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxDirection, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxOrdinalGroup: {
      const prefix = propertyId.value;
      const v = parseValue<i32>(input, options, i32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxOrdinalGroup, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxAlign: {
      const prefix = propertyId.value;
      const v = parseValue<BoxAlign>(input, options, boxAlignParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxAlign, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxFlex: {
      const prefix = propertyId.value;
      const v = parseValue<f32>(input, options, f32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxFlex, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxFlexGroup: {
      const prefix = propertyId.value;
      const v = parseValue<i32>(input, options, i32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxFlexGroup, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxPack: {
      const prefix = propertyId.value;
      const v = parseValue<BoxPack>(input, options, boxPackParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxPack, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.BoxLines: {
      const prefix = propertyId.value;
      const v = parseValue<BoxLines>(input, options, boxLinesParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BoxLines, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexPack: {
      const prefix = propertyId.value;
      const v = parseValue<FlexPack>(input, options, flexPackParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexPack, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexOrder: {
      const prefix = propertyId.value;
      const v = parseValue<i32>(input, options, i32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexOrder, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexAlign: {
      const prefix = propertyId.value;
      const v = parseValue<BoxAlign>(input, options, boxAlignParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexAlign, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexItemAlign: {
      const prefix = propertyId.value;
      const v = parseValue<FlexItemAlign>(input, options, flexItemAlignParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexItemAlign, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexLinePack: {
      const prefix = propertyId.value;
      const v = parseValue<FlexLinePack>(input, options, flexLinePackParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexLinePack, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexPositive: {
      const prefix = propertyId.value;
      const v = parseValue<f32>(input, options, f32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexPositive, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexNegative: {
      const prefix = propertyId.value;
      const v = parseValue<f32>(input, options, f32ParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexNegative, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.FlexPreferredSize: {
      const prefix = propertyId.value;
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FlexPreferredSize, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MarginTop: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginTop, value: v };
      break;
    }
    case PropertyIdKind.MarginBottom: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginBottom, value: v };
      break;
    }
    case PropertyIdKind.MarginLeft: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginLeft, value: v };
      break;
    }
    case PropertyIdKind.MarginRight: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginRight, value: v };
      break;
    }
    case PropertyIdKind.MarginBlockStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginBlockStart, value: v };
      break;
    }
    case PropertyIdKind.MarginBlockEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.MarginInlineStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginInlineStart, value: v };
      break;
    }
    case PropertyIdKind.MarginInlineEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.MarginBlock: {
      const v = parseValue<MarginBlock>(input, options, MarginBlock.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginBlock, value: v };
      break;
    }
    case PropertyIdKind.MarginInline: {
      const v = parseValue<MarginInline>(input, options, MarginInline.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MarginInline, value: v };
      break;
    }
    case PropertyIdKind.Margin: {
      const v = parseValue<Margin>(input, options, Margin.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Margin, value: v };
      break;
    }
    case PropertyIdKind.PaddingTop: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingTop, value: v };
      break;
    }
    case PropertyIdKind.PaddingBottom: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingBottom, value: v };
      break;
    }
    case PropertyIdKind.PaddingLeft: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingLeft, value: v };
      break;
    }
    case PropertyIdKind.PaddingRight: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingRight, value: v };
      break;
    }
    case PropertyIdKind.PaddingBlockStart: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingBlockStart, value: v };
      break;
    }
    case PropertyIdKind.PaddingBlockEnd: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.PaddingInlineStart: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingInlineStart, value: v };
      break;
    }
    case PropertyIdKind.PaddingInlineEnd: {
      const v = parseNonNegative2<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.PaddingBlock: {
      const v = parseNonNegative<PaddingBlock, typeof PaddingBlock>(input, options, PaddingBlock);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingBlock, value: v };
      break;
    }
    case PropertyIdKind.PaddingInline: {
      const v = parseNonNegative<PaddingInline, typeof PaddingInline>(input, options, PaddingInline);
      if (v !== null) return { kind: PropertyTablePropertyKind.PaddingInline, value: v };
      break;
    }
    case PropertyIdKind.Padding: {
      const v = parseNonNegative<Padding, typeof Padding>(input, options, Padding);
      if (v !== null) return { kind: PropertyTablePropertyKind.Padding, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginTop: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginTop, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginBottom: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginBottom, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginLeft: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginLeft, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginRight: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginRight, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginBlockStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginBlockStart, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginBlockEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginInlineStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginInlineStart, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginInlineEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginBlock: {
      const v = parseValue<ScrollMarginBlock>(input, options, ScrollMarginBlock.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginBlock, value: v };
      break;
    }
    case PropertyIdKind.ScrollMarginInline: {
      const v = parseValue<ScrollMarginInline>(input, options, ScrollMarginInline.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMarginInline, value: v };
      break;
    }
    case PropertyIdKind.ScrollMargin: {
      const v = parseValue<ScrollMargin>(input, options, ScrollMargin.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollMargin, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingTop: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingTop, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingBottom: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingBottom, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingLeft: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingLeft, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingRight: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingRight, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingBlockStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingBlockStart, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingBlockEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingBlockEnd, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingInlineStart: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingInlineStart, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingInlineEnd: {
      const v = parseValue<LengthPercentageOrAuto>(input, options, lengthPercentageOrAutoParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingInlineEnd, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingBlock: {
      const v = parseValue<ScrollPaddingBlock>(input, options, ScrollPaddingBlock.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingBlock, value: v };
      break;
    }
    case PropertyIdKind.ScrollPaddingInline: {
      const v = parseValue<ScrollPaddingInline>(input, options, ScrollPaddingInline.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPaddingInline, value: v };
      break;
    }
    case PropertyIdKind.ScrollPadding: {
      const v = parseValue<ScrollPadding>(input, options, ScrollPadding.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ScrollPadding, value: v };
      break;
    }
    case PropertyIdKind.FontWeight: {
      const v = parseValue<FontWeight>(input, options, fontWeightParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontWeight, value: v };
      break;
    }
    case PropertyIdKind.FontSize: {
      const v = parseNonNegative2<FontSize>(input, options, fontSizeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontSize, value: v };
      break;
    }
    case PropertyIdKind.FontStretch: {
      const v = parseValue<FontStretch>(input, options, fontStretchParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontStretch, value: v };
      break;
    }
    case PropertyIdKind.FontFamily: {
      const v = parseValue2<Pinned<Vec<FontFamily>>>(input, options, vecParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontFamily, value: v };
      break;
    }
    case PropertyIdKind.FontStyle: {
      const v = parseValue<FontStyle>(input, options, fontStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontStyle, value: v };
      break;
    }
    case PropertyIdKind.FontVariantCaps: {
      const v = parseValue<FontVariantCaps>(input, options, fontVariantCapsParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.FontVariantCaps, value: v };
      break;
    }
    case PropertyIdKind.LineHeight: {
      const v = parseValue<LineHeight>(input, options, lineHeightParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.LineHeight, value: v };
      break;
    }
    case PropertyIdKind.Font: {
      const v = parseValue2<Pinned<Font>>(input, options, Font.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Font, value: v };
      break;
    }
    case PropertyIdKind.TransitionProperty: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<PropertyId>>>(input, options, smallListParseWithOptions_PropertyId12);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransitionProperty, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransitionDuration: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<Time>>>(input, options, smallListParseWithOptions_Time12);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransitionDuration, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransitionDelay: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<Time>>>(input, options, smallListParseWithOptions_Time12);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransitionDelay, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransitionTimingFunction: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<EasingFunction>>>(input, options, smallListParseWithOptions_EasingFunction12);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransitionTimingFunction, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Transition: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<Transition>>>(input, options, smallListParseWithOptions_Transition12);
      if (v !== null) return { kind: PropertyTablePropertyKind.Transition, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Animation: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Records<Animation>>>(input, options, smallListParseWithOptions_Animation12);
      if (v !== null) return { kind: PropertyTablePropertyKind.Animation, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.AnimationName: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<AnimationName>>>(input, options, smallListParseWithOptions_AnimationName12);
      if (v !== null) return { kind: PropertyTablePropertyKind.AnimationName, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Transform: {
      const prefix = propertyId.value;
      const v = parseValue<TransformList>(input, options, TransformList.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Transform, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransformOrigin: {
      const prefix = propertyId.value;
      const v = parseValue<Position>(input, options, positionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransformOrigin, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransformStyle: {
      const prefix = propertyId.value;
      const v = parseValue<TransformStyle>(input, options, transformStyleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransformStyle, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TransformBox: {
      const v = parseValue<TransformBox>(input, options, transformBoxParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TransformBox, value: v };
      break;
    }
    case PropertyIdKind.BackfaceVisibility: {
      const prefix = propertyId.value;
      const v = parseValue<BackfaceVisibility>(input, options, backfaceVisibilityParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.BackfaceVisibility, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Perspective: {
      const prefix = propertyId.value;
      const v = parseValue<Perspective>(input, options, perspectiveParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Perspective, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.PerspectiveOrigin: {
      const prefix = propertyId.value;
      const v = parseValue<Position>(input, options, positionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.PerspectiveOrigin, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.Translate: {
      const v = parseValue<Translate>(input, options, translateParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Translate, value: v };
      break;
    }
    case PropertyIdKind.Rotate: {
      const v = parseValue<Rotate>(input, options, rotateParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Rotate, value: v };
      break;
    }
    case PropertyIdKind.Scale: {
      const v = parseValue<Scale>(input, options, scaleParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Scale, value: v };
      break;
    }
    case PropertyIdKind.TextDecorationColor: {
      const prefix = propertyId.value;
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TextDecorationColor, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TextEmphasisColor: {
      const prefix = propertyId.value;
      const v = parseValue<CssColor>(input, options, cssColorParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.TextEmphasisColor, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.TextShadow: {
      const v = parseValue2<Pinned<Vec<TextShadow>>>(input, options, smallListParseWithOptions_TextShadow12);
      if (v !== null) return { kind: PropertyTablePropertyKind.TextShadow, value: v };
      break;
    }
    case PropertyIdKind.Direction: {
      const v = parseValue<Direction>(input, options, directionParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.Direction, value: v };
      break;
    }
    case PropertyIdKind.MaskImage: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<Image>>>(input, options, smallListParseWithOptions_Image12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskImage, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskMode: {
      const v = parseValue2<Pinned<Vec<MaskMode>>>(input, options, smallListParseWithOptions_MaskMode12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskMode, value: v };
      break;
    }
    case PropertyIdKind.MaskRepeat: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<BackgroundRepeat>>>(input, options, smallListParseWithOptions_BackgroundRepeat12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskRepeat, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskPositionX: {
      const v = parseValue2<Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>>(
        input,
        options,
        smallListParseWithOptions_PositionComponentHorizontalPositionKeyword12,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskPositionX, value: v };
      break;
    }
    case PropertyIdKind.MaskPositionY: {
      const v = parseValue2<Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>>(
        input,
        options,
        smallListParseWithOptions_PositionComponentVerticalPositionKeyword12,
      );
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskPositionY, value: v };
      break;
    }
    case PropertyIdKind.MaskPosition: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<Position>>>(input, options, smallListParseWithOptions_PropertiesPositionPosition12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskPosition, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskClip: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<MaskClip>>>(input, options, smallListParseWithOptions_MaskClip12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskClip, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskOrigin: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<GeometryBox>>>(input, options, smallListParseWithOptions_GeometryBox12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskOrigin, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskSize: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<BackgroundSize>>>(input, options, smallListParseWithOptions_BackgroundSize12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskSize, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskComposite: {
      const v = parseValue2<Pinned<Vec<MaskComposite>>>(input, options, smallListParseWithOptions_MaskComposite12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskComposite, value: v };
      break;
    }
    case PropertyIdKind.MaskType: {
      const v = parseValue<MaskType>(input, options, maskTypeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskType, value: v };
      break;
    }
    case PropertyIdKind.Mask: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Records<Mask>>>(input, options, smallListParseWithOptions_Mask12);
      if (v !== null) return { kind: PropertyTablePropertyKind.Mask, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBorderSource: {
      const v = parseValue<Image>(input, options, imageParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderSource, value: v };
      break;
    }
    case PropertyIdKind.MaskBorderMode: {
      const v = parseValue<MaskBorderMode>(input, options, maskBorderModeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderMode, value: v };
      break;
    }
    case PropertyIdKind.MaskBorderSlice: {
      const v = parseValue<BorderImageSlice>(input, options, BorderImageSlice.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderSlice, value: v };
      break;
    }
    case PropertyIdKind.MaskBorderWidth: {
      const v = parseValue<Rect2<BorderImageSideWidth>>(input, options, Rect2.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderWidth, value: v };
      break;
    }
    case PropertyIdKind.MaskBorderOutset: {
      const v = parseValue<Rect2<LengthOrNumber>>(input, options, Rect2.parseWithOptions_2);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderOutset, value: v };
      break;
    }
    case PropertyIdKind.MaskBorderRepeat: {
      const v = parseValue<BorderImageRepeat>(input, options, BorderImageRepeat.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorderRepeat, value: v };
      break;
    }
    case PropertyIdKind.MaskBorder: {
      const v = parseValue2<Pinned<MaskBorder>>(input, options, MaskBorder.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBorder, value: v };
      break;
    }
    case PropertyIdKind.WebKitMaskComposite: {
      const v = parseValue2<Pinned<Vec<WebKitMaskComposite>>>(input, options, smallListParseWithOptions_WebKitMaskComposite12);
      if (v !== null) return { kind: PropertyTablePropertyKind.WebKitMaskComposite, value: v };
      break;
    }
    case PropertyIdKind.MaskSourceType: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<Vec<WebKitMaskSourceType>>>(input, options, smallListParseWithOptions_WebKitMaskSourceType12);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskSourceType, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImage: {
      const prefix = propertyId.value;
      const v = parseValue2<Pinned<BorderImage>>(input, options, BorderImage.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImage, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImageSource: {
      const prefix = propertyId.value;
      const v = parseValue<Image>(input, options, imageParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImageSource, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImageSlice: {
      const prefix = propertyId.value;
      const v = parseValue<BorderImageSlice>(input, options, BorderImageSlice.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImageSlice, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImageWidth: {
      const prefix = propertyId.value;
      const v = parseValue<Rect2<BorderImageSideWidth>>(input, options, Rect2.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImageWidth, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImageOutset: {
      const prefix = propertyId.value;
      const v = parseValue<Rect2<LengthOrNumber>>(input, options, Rect2.parseWithOptions_2);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImageOutset, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.MaskBoxImageRepeat: {
      const prefix = propertyId.value;
      const v = parseValue<BorderImageRepeat>(input, options, BorderImageRepeat.parseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.MaskBoxImageRepeat, value: [v, prefix] };
      break;
    }
    case PropertyIdKind.ColorScheme: {
      const v = parseValue<ColorScheme>(input, options, colorSchemeParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ColorScheme, value: v };
      break;
    }
    case PropertyIdKind.ViewTransitionName: {
      const v = parseValue<ViewTransitionName>(input, options, viewTransitionNameParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ViewTransitionName, value: v };
      break;
    }
    case PropertyIdKind.ViewTransitionClass: {
      const v = parseValue<NoneOrCustomIdentList>(input, options, noneOrCustomIdentListParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ViewTransitionClass, value: v };
      break;
    }
    case PropertyIdKind.ViewTransitionGroup: {
      const v = parseValue<ViewTransitionGroup>(input, options, viewTransitionGroupParseWithOptions);
      if (v !== null) return { kind: PropertyTablePropertyKind.ViewTransitionGroup, value: v };
      break;
    }
    case PropertyIdKind.All:
      return { kind: PropertyTablePropertyKind.All, value: cssWideKeywordParse(input) };
    case PropertyIdKind.Custom: {
      const name = propertyId.value;
      return { kind: PropertyTablePropertyKind.Custom, value: CustomProperty.parse(name, input, options) };
    }
    case PropertyIdKind.Unparsed:
      break;
  }
  // `var()`, or syntax the type lacks: the handlers still need to know the property.
  input.reset(state);
  if (propertyId.kind === PropertyIdKind.Animation || propertyId.kind === PropertyIdKind.AnimationName)
    return parseUnparsed(propertyId, input, options);
  return { kind: PropertyTablePropertyKind.Unparsed, value: pinned(UnparsedProperty.parse(propertyId, input, options)) };
}

export function propertyDeepClone(self: PropertyTableProperty): PropertyTableProperty {
  switch (self.kind) {
    case PropertyTablePropertyKind.BackgroundColor:
      return {
        kind: PropertyTablePropertyKind.BackgroundColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BackgroundImage:
      return {
        kind: PropertyTablePropertyKind.BackgroundImage,
        value: smallListDeepClone_Image12(self.value),
      };
    case PropertyTablePropertyKind.BackgroundPositionX: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundPositionX,
        value: smallListDeepClone_PositionComponentHorizontalPositionKeyword12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundPositionY: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundPositionY,
        value: smallListDeepClone_PositionComponentVerticalPositionKeyword12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundPosition: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundPosition,
        value: smallListDeepClone_BackgroundPosition12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundSize: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundSize,
        value: smallListDeepClone_BackgroundSize12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundRepeat: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundRepeat,
        value: smallListDeepClone_BackgroundRepeat12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundAttachment: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundAttachment,
        value: smallListDeepClone_BackgroundAttachment12(v),
      };
    }
    case PropertyTablePropertyKind.BackgroundClip: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundClip,
        value: [pinned(smallListDeepClone_BackgroundClip12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.BackgroundOrigin: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackgroundOrigin,
        value: smallListDeepClone_BackgroundOrigin12(v),
      };
    }
    case PropertyTablePropertyKind.Background:
      return {
        kind: PropertyTablePropertyKind.Background,
        value: smallListDeepClone_Background1(self.value),
      };
    case PropertyTablePropertyKind.BoxShadow: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BoxShadow,
        value: [pinned(smallListDeepClone_BoxShadow1(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.Opacity:
      return { kind: PropertyTablePropertyKind.Opacity, value: f32DeepClone(self.value) };
    case PropertyTablePropertyKind.Color:
      return { kind: PropertyTablePropertyKind.Color, value: cssColorDeepClone(self.value) };
    case PropertyTablePropertyKind.Display:
      return { kind: PropertyTablePropertyKind.Display, value: self.value };
    case PropertyTablePropertyKind.Visibility:
      return {
        kind: PropertyTablePropertyKind.Visibility,
        value: self.value,
      };
    case PropertyTablePropertyKind.Width:
      return { kind: PropertyTablePropertyKind.Width, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.Height:
      return { kind: PropertyTablePropertyKind.Height, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MinWidth:
      return { kind: PropertyTablePropertyKind.MinWidth, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MinHeight:
      return { kind: PropertyTablePropertyKind.MinHeight, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MaxWidth:
      return { kind: PropertyTablePropertyKind.MaxWidth, value: maxSizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MaxHeight:
      return { kind: PropertyTablePropertyKind.MaxHeight, value: maxSizeDeepClone(self.value) };
    case PropertyTablePropertyKind.BlockSize:
      return { kind: PropertyTablePropertyKind.BlockSize, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.InlineSize:
      return { kind: PropertyTablePropertyKind.InlineSize, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MinBlockSize:
      return { kind: PropertyTablePropertyKind.MinBlockSize, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MinInlineSize:
      return { kind: PropertyTablePropertyKind.MinInlineSize, value: sizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MaxBlockSize:
      return { kind: PropertyTablePropertyKind.MaxBlockSize, value: maxSizeDeepClone(self.value) };
    case PropertyTablePropertyKind.MaxInlineSize:
      return { kind: PropertyTablePropertyKind.MaxInlineSize, value: maxSizeDeepClone(self.value) };
    case PropertyTablePropertyKind.BoxSizing: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BoxSizing,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.AspectRatio:
      return {
        kind: PropertyTablePropertyKind.AspectRatio,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.Overflow:
      return { kind: PropertyTablePropertyKind.Overflow, value: self.value.deepClone() };
    case PropertyTablePropertyKind.OverflowX:
      return {
        kind: PropertyTablePropertyKind.OverflowX,
        value: self.value,
      };
    case PropertyTablePropertyKind.OverflowY:
      return {
        kind: PropertyTablePropertyKind.OverflowY,
        value: self.value,
      };
    case PropertyTablePropertyKind.TextOverflow: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TextOverflow,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.Position:
      return { kind: PropertyTablePropertyKind.Position, value: self.value };
    case PropertyTablePropertyKind.Top:
      return {
        kind: PropertyTablePropertyKind.Top,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.Bottom:
      return {
        kind: PropertyTablePropertyKind.Bottom,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.Left:
      return {
        kind: PropertyTablePropertyKind.Left,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.Right:
      return {
        kind: PropertyTablePropertyKind.Right,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.InsetBlockStart:
      return {
        kind: PropertyTablePropertyKind.InsetBlockStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.InsetBlockEnd:
      return {
        kind: PropertyTablePropertyKind.InsetBlockEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.InsetInlineStart:
      return {
        kind: PropertyTablePropertyKind.InsetInlineStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.InsetInlineEnd:
      return {
        kind: PropertyTablePropertyKind.InsetInlineEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.InsetBlock:
      return { kind: PropertyTablePropertyKind.InsetBlock, value: self.value.deepClone() };
    case PropertyTablePropertyKind.InsetInline:
      return { kind: PropertyTablePropertyKind.InsetInline, value: self.value.deepClone() };
    case PropertyTablePropertyKind.Inset:
      return { kind: PropertyTablePropertyKind.Inset, value: self.value.deepClone() };
    case PropertyTablePropertyKind.BorderSpacing: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderSpacing,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderTopColor:
      return {
        kind: PropertyTablePropertyKind.BorderTopColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBottomColor:
      return {
        kind: PropertyTablePropertyKind.BorderBottomColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderLeftColor:
      return {
        kind: PropertyTablePropertyKind.BorderLeftColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderRightColor:
      return {
        kind: PropertyTablePropertyKind.BorderRightColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBlockStartColor:
      return {
        kind: PropertyTablePropertyKind.BorderBlockStartColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBlockEndColor:
      return {
        kind: PropertyTablePropertyKind.BorderBlockEndColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderInlineStartColor:
      return {
        kind: PropertyTablePropertyKind.BorderInlineStartColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderInlineEndColor:
      return {
        kind: PropertyTablePropertyKind.BorderInlineEndColor,
        value: cssColorDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderTopStyle:
      return {
        kind: PropertyTablePropertyKind.BorderTopStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderBottomStyle:
      return {
        kind: PropertyTablePropertyKind.BorderBottomStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderLeftStyle:
      return {
        kind: PropertyTablePropertyKind.BorderLeftStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderRightStyle:
      return {
        kind: PropertyTablePropertyKind.BorderRightStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderBlockStartStyle:
      return {
        kind: PropertyTablePropertyKind.BorderBlockStartStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderBlockEndStyle:
      return {
        kind: PropertyTablePropertyKind.BorderBlockEndStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderInlineStartStyle:
      return {
        kind: PropertyTablePropertyKind.BorderInlineStartStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderInlineEndStyle:
      return {
        kind: PropertyTablePropertyKind.BorderInlineEndStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.BorderTopWidth:
      return {
        kind: PropertyTablePropertyKind.BorderTopWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBottomWidth:
      return {
        kind: PropertyTablePropertyKind.BorderBottomWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderLeftWidth:
      return {
        kind: PropertyTablePropertyKind.BorderLeftWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderRightWidth:
      return {
        kind: PropertyTablePropertyKind.BorderRightWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBlockStartWidth:
      return {
        kind: PropertyTablePropertyKind.BorderBlockStartWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderBlockEndWidth:
      return {
        kind: PropertyTablePropertyKind.BorderBlockEndWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderInlineStartWidth:
      return {
        kind: PropertyTablePropertyKind.BorderInlineStartWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderInlineEndWidth:
      return {
        kind: PropertyTablePropertyKind.BorderInlineEndWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.BorderTopLeftRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderTopLeftRadius,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderTopRightRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderTopRightRadius,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderBottomLeftRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBottomLeftRadius,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderBottomRightRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBottomRightRadius,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderStartStartRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderStartStartRadius,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderStartEndRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderStartEndRadius,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderEndStartRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderEndStartRadius,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderEndEndRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderEndEndRadius,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderRadius: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderRadius,
        value: [pinned(v[0].deepCloneDeepClone()), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderImageSource:
      return { kind: PropertyTablePropertyKind.BorderImageSource, value: imageDeepClone(self.value) };
    case PropertyTablePropertyKind.BorderImageOutset: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderImageOutset,
        value: rectDeepCloneDeepClone_LengthOrNumber(v),
      };
    }
    case PropertyTablePropertyKind.BorderImageRepeat:
      return {
        kind: PropertyTablePropertyKind.BorderImageRepeat,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.BorderImageWidth: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderImageWidth,
        value: rectDeepCloneDeepClone_BorderImageSideWidth(v),
      };
    }
    case PropertyTablePropertyKind.BorderImageSlice:
      return {
        kind: PropertyTablePropertyKind.BorderImageSlice,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.BorderImage: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderImage,
        value: [pinned(v[0].deepCloneDeepClone()), v[1]],
      };
    }
    case PropertyTablePropertyKind.BorderColor:
      return {
        kind: PropertyTablePropertyKind.BorderColor,
        value: pinned(self.value.deepClone()),
      };
    case PropertyTablePropertyKind.BorderStyle:
      return { kind: PropertyTablePropertyKind.BorderStyle, value: self.value.deepClone() };
    case PropertyTablePropertyKind.BorderWidth:
      return { kind: PropertyTablePropertyKind.BorderWidth, value: self.value.deepClone() };
    case PropertyTablePropertyKind.BorderBlockColor:
      return {
        kind: PropertyTablePropertyKind.BorderBlockColor,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.BorderBlockStyle:
      return {
        kind: PropertyTablePropertyKind.BorderBlockStyle,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.BorderBlockWidth:
      return {
        kind: PropertyTablePropertyKind.BorderBlockWidth,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.BorderInlineColor:
      return {
        kind: PropertyTablePropertyKind.BorderInlineColor,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.BorderInlineStyle:
      return {
        kind: PropertyTablePropertyKind.BorderInlineStyle,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.BorderInlineWidth:
      return {
        kind: PropertyTablePropertyKind.BorderInlineWidth,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.Border: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Border,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderTop: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderTop,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderBottom: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBottom,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderLeft: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderLeft,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderRight: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderRight,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderBlock: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBlock,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderBlockStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBlockStart,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderBlockEnd: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderBlockEnd,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderInline: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderInline,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderInlineStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderInlineStart,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.BorderInlineEnd: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BorderInlineEnd,
        value: v.deepCloneDeepClone(),
      };
    }
    case PropertyTablePropertyKind.Outline: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Outline,
        value: v.deepCloneDeepClone_2(),
      };
    }
    case PropertyTablePropertyKind.OutlineColor:
      return { kind: PropertyTablePropertyKind.OutlineColor, value: cssColorDeepClone(self.value) };
    case PropertyTablePropertyKind.OutlineStyle:
      return {
        kind: PropertyTablePropertyKind.OutlineStyle,
        value: self.value,
      };
    case PropertyTablePropertyKind.OutlineWidth:
      return {
        kind: PropertyTablePropertyKind.OutlineWidth,
        value: borderSideWidthDeepClone(self.value),
      };
    case PropertyTablePropertyKind.FlexDirection: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.FlexDirection,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.FlexWrap: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexWrap, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.FlexFlow: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexFlow, value: [v[0].deepClone(), v[1]] };
    }
    case PropertyTablePropertyKind.FlexGrow: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexGrow, value: [f32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.FlexShrink: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexShrink, value: [f32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.FlexBasis: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.FlexBasis,
        value: [lengthPercentageOrAutoDeepClone(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.Flex: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.Flex, value: [v[0].deepClone(), v[1]] };
    }
    case PropertyTablePropertyKind.Order: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.Order, value: [i32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.AlignContent: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.AlignContent,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.JustifyContent: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.JustifyContent,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.PlaceContent:
      return {
        kind: PropertyTablePropertyKind.PlaceContent,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.AlignSelf: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.AlignSelf,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.JustifySelf:
      return {
        kind: PropertyTablePropertyKind.JustifySelf,
        value: self.value,
      };
    case PropertyTablePropertyKind.PlaceSelf:
      return { kind: PropertyTablePropertyKind.PlaceSelf, value: self.value.deepClone() };
    case PropertyTablePropertyKind.AlignItems: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.AlignItems,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.JustifyItems:
      return {
        kind: PropertyTablePropertyKind.JustifyItems,
        value: self.value,
      };
    case PropertyTablePropertyKind.PlaceItems:
      return { kind: PropertyTablePropertyKind.PlaceItems, value: self.value.deepClone() };
    case PropertyTablePropertyKind.RowGap:
      return { kind: PropertyTablePropertyKind.RowGap, value: gapValueDeepClone(self.value) };
    case PropertyTablePropertyKind.ColumnGap:
      return { kind: PropertyTablePropertyKind.ColumnGap, value: gapValueDeepClone(self.value) };
    case PropertyTablePropertyKind.Gap:
      return { kind: PropertyTablePropertyKind.Gap, value: self.value.deepClone() };
    case PropertyTablePropertyKind.BoxOrient: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BoxOrient,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.BoxDirection: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BoxDirection,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.BoxOrdinalGroup: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxOrdinalGroup, value: [i32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.BoxAlign: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxAlign, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.BoxFlex: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxFlex, value: [f32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.BoxFlexGroup: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxFlexGroup, value: [i32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.BoxPack: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxPack, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.BoxLines: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.BoxLines, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.FlexPack: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexPack, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.FlexOrder: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexOrder, value: [i32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.FlexAlign: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexAlign, value: [v[0], v[1]] };
    }
    case PropertyTablePropertyKind.FlexItemAlign: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.FlexItemAlign,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.FlexLinePack: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.FlexLinePack,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.FlexPositive: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexPositive, value: [f32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.FlexNegative: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.FlexNegative, value: [f32DeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.FlexPreferredSize: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.FlexPreferredSize,
        value: [lengthPercentageOrAutoDeepClone(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.MarginTop:
      return {
        kind: PropertyTablePropertyKind.MarginTop,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginBottom:
      return {
        kind: PropertyTablePropertyKind.MarginBottom,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginLeft:
      return {
        kind: PropertyTablePropertyKind.MarginLeft,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginRight:
      return {
        kind: PropertyTablePropertyKind.MarginRight,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginBlockStart:
      return {
        kind: PropertyTablePropertyKind.MarginBlockStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginBlockEnd:
      return {
        kind: PropertyTablePropertyKind.MarginBlockEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginInlineStart:
      return {
        kind: PropertyTablePropertyKind.MarginInlineStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginInlineEnd:
      return {
        kind: PropertyTablePropertyKind.MarginInlineEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.MarginBlock:
      return { kind: PropertyTablePropertyKind.MarginBlock, value: self.value.deepClone() };
    case PropertyTablePropertyKind.MarginInline:
      return {
        kind: PropertyTablePropertyKind.MarginInline,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.Margin:
      return { kind: PropertyTablePropertyKind.Margin, value: self.value.deepClone() };
    case PropertyTablePropertyKind.PaddingTop:
      return {
        kind: PropertyTablePropertyKind.PaddingTop,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingBottom:
      return {
        kind: PropertyTablePropertyKind.PaddingBottom,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingLeft:
      return {
        kind: PropertyTablePropertyKind.PaddingLeft,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingRight:
      return {
        kind: PropertyTablePropertyKind.PaddingRight,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingBlockStart:
      return {
        kind: PropertyTablePropertyKind.PaddingBlockStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingBlockEnd:
      return {
        kind: PropertyTablePropertyKind.PaddingBlockEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingInlineStart:
      return {
        kind: PropertyTablePropertyKind.PaddingInlineStart,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingInlineEnd:
      return {
        kind: PropertyTablePropertyKind.PaddingInlineEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.PaddingBlock:
      return {
        kind: PropertyTablePropertyKind.PaddingBlock,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.PaddingInline:
      return {
        kind: PropertyTablePropertyKind.PaddingInline,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.Padding:
      return { kind: PropertyTablePropertyKind.Padding, value: self.value.deepClone() };
    case PropertyTablePropertyKind.ScrollMarginTop:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginTop,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginBottom:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginBottom,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginLeft:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginLeft,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginRight:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginRight,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginBlockStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.ScrollMarginBlockStart,
        value: lengthPercentageOrAutoDeepClone(v),
      };
    }
    case PropertyTablePropertyKind.ScrollMarginBlockEnd:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginBlockEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginInlineStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.ScrollMarginInlineStart,
        value: lengthPercentageOrAutoDeepClone(v),
      };
    }
    case PropertyTablePropertyKind.ScrollMarginInlineEnd:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginInlineEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollMarginBlock:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginBlock,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.ScrollMarginInline:
      return {
        kind: PropertyTablePropertyKind.ScrollMarginInline,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.ScrollMargin:
      return {
        kind: PropertyTablePropertyKind.ScrollMargin,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.ScrollPaddingTop:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingTop,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollPaddingBottom:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingBottom,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollPaddingLeft:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingLeft,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollPaddingRight:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingRight,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollPaddingBlockStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingBlockStart,
        value: lengthPercentageOrAutoDeepClone(v),
      };
    }
    case PropertyTablePropertyKind.ScrollPaddingBlockEnd:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingBlockEnd,
        value: lengthPercentageOrAutoDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ScrollPaddingInlineStart: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingInlineStart,
        value: lengthPercentageOrAutoDeepClone(v),
      };
    }
    case PropertyTablePropertyKind.ScrollPaddingInlineEnd: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingInlineEnd,
        value: lengthPercentageOrAutoDeepClone(v),
      };
    }
    case PropertyTablePropertyKind.ScrollPaddingBlock:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingBlock,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.ScrollPaddingInline:
      return {
        kind: PropertyTablePropertyKind.ScrollPaddingInline,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.ScrollPadding:
      return {
        kind: PropertyTablePropertyKind.ScrollPadding,
        value: self.value.deepClone(),
      };
    case PropertyTablePropertyKind.FontWeight:
      return {
        kind: PropertyTablePropertyKind.FontWeight,
        value: self.value,
      };
    case PropertyTablePropertyKind.FontSize:
      return { kind: PropertyTablePropertyKind.FontSize, value: fontSizeDeepClone(self.value) };
    case PropertyTablePropertyKind.FontStretch:
      return {
        kind: PropertyTablePropertyKind.FontStretch,
        value: self.value,
      };
    case PropertyTablePropertyKind.FontFamily:
      return {
        kind: PropertyTablePropertyKind.FontFamily,
        value: vecDeepClone_FontFamily2(self.value),
      };
    case PropertyTablePropertyKind.FontStyle:
      return { kind: PropertyTablePropertyKind.FontStyle, value: self.value };
    case PropertyTablePropertyKind.FontVariantCaps:
      return {
        kind: PropertyTablePropertyKind.FontVariantCaps,
        value: self.value,
      };
    case PropertyTablePropertyKind.LineHeight:
      return {
        kind: PropertyTablePropertyKind.LineHeight,
        value: lineHeightDeepClone(self.value),
      };
    case PropertyTablePropertyKind.Font:
      return { kind: PropertyTablePropertyKind.Font, value: pinned(self.value.deepClone()) };
    case PropertyTablePropertyKind.TransitionProperty: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransitionProperty,
        value: [pinned(smallListDeepClone_PropertyId12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.TransitionDuration: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransitionDuration,
        value: [pinned(smallListDeepClone_Time12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.TransitionDelay: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransitionDelay,
        value: [pinned(smallListDeepClone_Time12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.TransitionTimingFunction: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransitionTimingFunction,
        value: [pinned(smallListDeepClone_EasingFunction12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.Transition: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Transition,
        value: [pinned(smallListDeepClone_Transition12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.Animation: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Animation,
        value: [pinned(smallListDeepClone_Animation1(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.AnimationName: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.AnimationName,
        value: [pinned(smallListDeepClone_AnimationName12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.Transform: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Transform,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.TransformOrigin: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransformOrigin,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.TransformStyle: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TransformStyle,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.TransformBox:
      return {
        kind: PropertyTablePropertyKind.TransformBox,
        value: self.value,
      };
    case PropertyTablePropertyKind.BackfaceVisibility: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.BackfaceVisibility,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.Perspective: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Perspective,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.PerspectiveOrigin: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.PerspectiveOrigin,
        value: [v[0], v[1]],
      };
    }
    case PropertyTablePropertyKind.Translate:
      return { kind: PropertyTablePropertyKind.Translate, value: translateDeepClone(self.value) };
    case PropertyTablePropertyKind.Rotate:
      return { kind: PropertyTablePropertyKind.Rotate, value: self.value };
    case PropertyTablePropertyKind.Scale:
      return { kind: PropertyTablePropertyKind.Scale, value: self.value };
    case PropertyTablePropertyKind.TextDecorationColor: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TextDecorationColor,
        value: [cssColorDeepClone(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.TextEmphasisColor: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.TextEmphasisColor,
        value: [cssColorDeepClone(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.TextShadow:
      return {
        kind: PropertyTablePropertyKind.TextShadow,
        value: smallListDeepClone_TextShadow12(self.value),
      };
    case PropertyTablePropertyKind.Direction:
      return { kind: PropertyTablePropertyKind.Direction, value: self.value };
    case PropertyTablePropertyKind.Composes:
      return {
        kind: PropertyTablePropertyKind.Composes,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.MaskImage: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskImage,
        value: [pinned(smallListDeepClone_Image12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskMode:
      return {
        kind: PropertyTablePropertyKind.MaskMode,
        value: smallListDeepClone_MaskMode12(self.value),
      };
    case PropertyTablePropertyKind.MaskRepeat: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskRepeat,
        value: [pinned(smallListDeepClone_BackgroundRepeat12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskPositionX: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskPositionX,
        value: smallListDeepClone_PositionComponentHorizontalPositionKeyword12(v),
      };
    }
    case PropertyTablePropertyKind.MaskPositionY: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskPositionY,
        value: smallListDeepClone_PositionComponentVerticalPositionKeyword12(v),
      };
    }
    case PropertyTablePropertyKind.MaskPosition: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskPosition,
        value: [pinned(smallListDeepClone_PropertiesPositionPosition12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskClip: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskClip,
        value: [pinned(smallListDeepClone_MaskClip12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskOrigin: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskOrigin,
        value: [pinned(smallListDeepClone_GeometryBox12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskSize: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskSize,
        value: [pinned(smallListDeepClone_BackgroundSize12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskComposite: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskComposite,
        value: smallListDeepClone_MaskComposite12(v),
      };
    }
    case PropertyTablePropertyKind.MaskType:
      return { kind: PropertyTablePropertyKind.MaskType, value: self.value };
    case PropertyTablePropertyKind.Mask: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.Mask,
        value: [pinned(smallListDeepClone_Mask1(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBorderSource:
      return { kind: PropertyTablePropertyKind.MaskBorderSource, value: imageDeepClone(self.value) };
    case PropertyTablePropertyKind.MaskBorderMode:
      return {
        kind: PropertyTablePropertyKind.MaskBorderMode,
        value: self.value,
      };
    case PropertyTablePropertyKind.MaskBorderSlice:
      return {
        kind: PropertyTablePropertyKind.MaskBorderSlice,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.MaskBorderWidth: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBorderWidth,
        value: rectDeepCloneDeepClone_BorderImageSideWidth(v),
      };
    }
    case PropertyTablePropertyKind.MaskBorderOutset: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBorderOutset,
        value: rectDeepCloneDeepClone_LengthOrNumber(v),
      };
    }
    case PropertyTablePropertyKind.MaskBorderRepeat:
      return {
        kind: PropertyTablePropertyKind.MaskBorderRepeat,
        value: self.value.deepCloneDeepClone(),
      };
    case PropertyTablePropertyKind.MaskBorder:
      return {
        kind: PropertyTablePropertyKind.MaskBorder,
        value: pinned(self.value.deepClone()),
      };
    case PropertyTablePropertyKind.WebKitMaskComposite: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.WebKitMaskComposite,
        value: smallListDeepClone_WebKitMaskComposite12(v),
      };
    }
    case PropertyTablePropertyKind.MaskSourceType: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskSourceType,
        value: [pinned(smallListDeepClone_WebKitMaskSourceType12(v[0])), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBoxImage: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBoxImage,
        value: [pinned(v[0].deepCloneDeepClone()), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBoxImageSource: {
      const v = self.value;
      return { kind: PropertyTablePropertyKind.MaskBoxImageSource, value: [imageDeepClone(v[0]), v[1]] };
    }
    case PropertyTablePropertyKind.MaskBoxImageSlice: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBoxImageSlice,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBoxImageWidth: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBoxImageWidth,
        value: [rectDeepCloneDeepClone_BorderImageSideWidth(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBoxImageOutset: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBoxImageOutset,
        value: [rectDeepCloneDeepClone_LengthOrNumber(v[0]), v[1]],
      };
    }
    case PropertyTablePropertyKind.MaskBoxImageRepeat: {
      const v = self.value;
      return {
        kind: PropertyTablePropertyKind.MaskBoxImageRepeat,
        value: [v[0].deepCloneDeepClone(), v[1]],
      };
    }
    case PropertyTablePropertyKind.ColorScheme:
      return { kind: PropertyTablePropertyKind.ColorScheme, value: self.value };
    case PropertyTablePropertyKind.ViewTransitionName:
      return {
        kind: PropertyTablePropertyKind.ViewTransitionName,
        value: viewTransitionNameDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ViewTransitionClass:
      return {
        kind: PropertyTablePropertyKind.ViewTransitionClass,
        value: noneOrCustomIdentListDeepClone(self.value),
      };
    case PropertyTablePropertyKind.ViewTransitionGroup:
      return {
        kind: PropertyTablePropertyKind.ViewTransitionGroup,
        value: viewTransitionGroupDeepClone(self.value),
      };
    case PropertyTablePropertyKind.All:
      return { kind: PropertyTablePropertyKind.All, value: self.value };
    case PropertyTablePropertyKind.Unparsed:
      return { kind: PropertyTablePropertyKind.Unparsed, value: pinned(self.value.deepClone()) };
    case PropertyTablePropertyKind.Custom:
      return { kind: PropertyTablePropertyKind.Custom, value: self.value.deepClone() };
  }
}

export function propertyEql(self: PropertyTableProperty, other: PropertyTableProperty): boolean {
  switch (self.kind) {
    case PropertyTablePropertyKind.BackgroundColor:
      return other.kind === PropertyTablePropertyKind.BackgroundColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundImage:
      return other.kind === PropertyTablePropertyKind.BackgroundImage && smallListEql_Image12(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundPositionX:
      if (other.kind === PropertyTablePropertyKind.BackgroundPositionX) {
        const a = self.value;
        const b = other.value;
        return smallListEql_PositionComponentHorizontalPositionKeyword12(a, b);
      }
      break;
    case PropertyTablePropertyKind.BackgroundPositionY:
      if (other.kind === PropertyTablePropertyKind.BackgroundPositionY) {
        const a = self.value;
        return smallListEql_PositionComponentVerticalPositionKeyword12(a, other.value);
      }
      break;
    case PropertyTablePropertyKind.BackgroundPosition:
      return other.kind === PropertyTablePropertyKind.BackgroundPosition && smallListEql_BackgroundPosition12(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundSize:
      return other.kind === PropertyTablePropertyKind.BackgroundSize && smallListEql_BackgroundSize12(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundRepeat:
      return other.kind === PropertyTablePropertyKind.BackgroundRepeat && smallListEql_BackgroundRepeat12(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundAttachment:
      return other.kind === PropertyTablePropertyKind.BackgroundAttachment && smallListEql_BackgroundAttachment12(self.value, other.value);
    case PropertyTablePropertyKind.BackgroundClip:
      if (other.kind === PropertyTablePropertyKind.BackgroundClip) {
        const a = self.value;
        const b = other.value;
        return smallListEql_BackgroundClip12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BackgroundOrigin:
      return other.kind === PropertyTablePropertyKind.BackgroundOrigin && smallListEql_BackgroundOrigin12(self.value, other.value);
    case PropertyTablePropertyKind.Background:
      return other.kind === PropertyTablePropertyKind.Background && smallListEql_Background12(self.value, other.value);
    case PropertyTablePropertyKind.BoxShadow:
      if (other.kind === PropertyTablePropertyKind.BoxShadow) {
        const a = self.value;
        const b = other.value;
        return smallListEql_BoxShadow12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Opacity:
      return other.kind === PropertyTablePropertyKind.Opacity && f32Eql(self.value, other.value);
    case PropertyTablePropertyKind.Color:
      return other.kind === PropertyTablePropertyKind.Color && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.Display:
      return other.kind === PropertyTablePropertyKind.Display && displayEql(self.value, other.value);
    case PropertyTablePropertyKind.Visibility:
      return other.kind === PropertyTablePropertyKind.Visibility && visibilityEql(self.value, other.value);
    case PropertyTablePropertyKind.Width:
      return other.kind === PropertyTablePropertyKind.Width && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.Height:
      return other.kind === PropertyTablePropertyKind.Height && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MinWidth:
      return other.kind === PropertyTablePropertyKind.MinWidth && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MinHeight:
      return other.kind === PropertyTablePropertyKind.MinHeight && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MaxWidth:
      return other.kind === PropertyTablePropertyKind.MaxWidth && maxSizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MaxHeight:
      return other.kind === PropertyTablePropertyKind.MaxHeight && maxSizeEql(self.value, other.value);
    case PropertyTablePropertyKind.BlockSize:
      return other.kind === PropertyTablePropertyKind.BlockSize && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.InlineSize:
      return other.kind === PropertyTablePropertyKind.InlineSize && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MinBlockSize:
      return other.kind === PropertyTablePropertyKind.MinBlockSize && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MinInlineSize:
      return other.kind === PropertyTablePropertyKind.MinInlineSize && sizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MaxBlockSize:
      return other.kind === PropertyTablePropertyKind.MaxBlockSize && maxSizeEql(self.value, other.value);
    case PropertyTablePropertyKind.MaxInlineSize:
      return other.kind === PropertyTablePropertyKind.MaxInlineSize && maxSizeEql(self.value, other.value);
    case PropertyTablePropertyKind.BoxSizing:
      if (other.kind === PropertyTablePropertyKind.BoxSizing) {
        const a = self.value;
        const b = other.value;
        return boxSizingEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.AspectRatio:
      return other.kind === PropertyTablePropertyKind.AspectRatio && self.value.eqlAspectRatio(other.value);
    case PropertyTablePropertyKind.Overflow:
      return other.kind === PropertyTablePropertyKind.Overflow && self.value.eql(other.value);
    case PropertyTablePropertyKind.OverflowX:
      return other.kind === PropertyTablePropertyKind.OverflowX && overflowKeywordEql(self.value, other.value);
    case PropertyTablePropertyKind.OverflowY:
      return other.kind === PropertyTablePropertyKind.OverflowY && overflowKeywordEql(self.value, other.value);
    case PropertyTablePropertyKind.TextOverflow:
      if (other.kind === PropertyTablePropertyKind.TextOverflow) {
        const a = self.value;
        const b = other.value;
        return textOverflowEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Position:
      return other.kind === PropertyTablePropertyKind.Position && positionEql(self.value, other.value);
    case PropertyTablePropertyKind.Top:
      return other.kind === PropertyTablePropertyKind.Top && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.Bottom:
      return other.kind === PropertyTablePropertyKind.Bottom && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.Left:
      return other.kind === PropertyTablePropertyKind.Left && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.Right:
      return other.kind === PropertyTablePropertyKind.Right && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.InsetBlockStart:
      return other.kind === PropertyTablePropertyKind.InsetBlockStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.InsetBlockEnd:
      return other.kind === PropertyTablePropertyKind.InsetBlockEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.InsetInlineStart:
      return other.kind === PropertyTablePropertyKind.InsetInlineStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.InsetInlineEnd:
      return other.kind === PropertyTablePropertyKind.InsetInlineEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.InsetBlock:
      return other.kind === PropertyTablePropertyKind.InsetBlock && self.value.eql(other.value);
    case PropertyTablePropertyKind.InsetInline:
      return other.kind === PropertyTablePropertyKind.InsetInline && self.value.eql(other.value);
    case PropertyTablePropertyKind.Inset:
      return other.kind === PropertyTablePropertyKind.Inset && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderSpacing:
      return other.kind === PropertyTablePropertyKind.BorderSpacing && self.value.eqlSize2DDimensionPercentageLengthValue(other.value);
    case PropertyTablePropertyKind.BorderTopColor:
      return other.kind === PropertyTablePropertyKind.BorderTopColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBottomColor:
      return other.kind === PropertyTablePropertyKind.BorderBottomColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderLeftColor:
      return other.kind === PropertyTablePropertyKind.BorderLeftColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderRightColor:
      return other.kind === PropertyTablePropertyKind.BorderRightColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockStartColor:
      return other.kind === PropertyTablePropertyKind.BorderBlockStartColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockEndColor:
      return other.kind === PropertyTablePropertyKind.BorderBlockEndColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineStartColor:
      return other.kind === PropertyTablePropertyKind.BorderInlineStartColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineEndColor:
      return other.kind === PropertyTablePropertyKind.BorderInlineEndColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderTopStyle:
      return other.kind === PropertyTablePropertyKind.BorderTopStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBottomStyle:
      return other.kind === PropertyTablePropertyKind.BorderBottomStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderLeftStyle:
      return other.kind === PropertyTablePropertyKind.BorderLeftStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderRightStyle:
      return other.kind === PropertyTablePropertyKind.BorderRightStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockStartStyle:
      return other.kind === PropertyTablePropertyKind.BorderBlockStartStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockEndStyle:
      return other.kind === PropertyTablePropertyKind.BorderBlockEndStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineStartStyle:
      return other.kind === PropertyTablePropertyKind.BorderInlineStartStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineEndStyle:
      return other.kind === PropertyTablePropertyKind.BorderInlineEndStyle && lineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderTopWidth:
      return other.kind === PropertyTablePropertyKind.BorderTopWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBottomWidth:
      return other.kind === PropertyTablePropertyKind.BorderBottomWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderLeftWidth:
      return other.kind === PropertyTablePropertyKind.BorderLeftWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderRightWidth:
      return other.kind === PropertyTablePropertyKind.BorderRightWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockStartWidth:
      return other.kind === PropertyTablePropertyKind.BorderBlockStartWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockEndWidth:
      return other.kind === PropertyTablePropertyKind.BorderBlockEndWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineStartWidth:
      return other.kind === PropertyTablePropertyKind.BorderInlineStartWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineEndWidth:
      return other.kind === PropertyTablePropertyKind.BorderInlineEndWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderTopLeftRadius:
      if (other.kind === PropertyTablePropertyKind.BorderTopLeftRadius) {
        const a = self.value;
        const b = other.value;
        return a[0].eqlSize2DDimensionPercentageLengthValue(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderTopRightRadius:
      if (other.kind === PropertyTablePropertyKind.BorderTopRightRadius) {
        const a = self.value;
        const b = other.value;
        return a[0].eqlSize2DDimensionPercentageLengthValue(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderBottomLeftRadius:
      if (other.kind === PropertyTablePropertyKind.BorderBottomLeftRadius) {
        const a = self.value;
        const b = other.value;
        return a[0].eqlSize2DDimensionPercentageLengthValue(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderBottomRightRadius:
      if (other.kind === PropertyTablePropertyKind.BorderBottomRightRadius) {
        const a = self.value;
        const b = other.value;
        return a[0].eqlSize2DDimensionPercentageLengthValue(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderStartStartRadius:
      return (
        other.kind === PropertyTablePropertyKind.BorderStartStartRadius && self.value.eqlSize2DDimensionPercentageLengthValue(other.value)
      );
    case PropertyTablePropertyKind.BorderStartEndRadius:
      return (
        other.kind === PropertyTablePropertyKind.BorderStartEndRadius && self.value.eqlSize2DDimensionPercentageLengthValue(other.value)
      );
    case PropertyTablePropertyKind.BorderEndStartRadius:
      return (
        other.kind === PropertyTablePropertyKind.BorderEndStartRadius && self.value.eqlSize2DDimensionPercentageLengthValue(other.value)
      );
    case PropertyTablePropertyKind.BorderEndEndRadius:
      return other.kind === PropertyTablePropertyKind.BorderEndEndRadius && self.value.eqlSize2DDimensionPercentageLengthValue(other.value);
    case PropertyTablePropertyKind.BorderRadius:
      if (other.kind === PropertyTablePropertyKind.BorderRadius) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderImageSource:
      return other.kind === PropertyTablePropertyKind.BorderImageSource && imageEql(self.value, other.value);
    case PropertyTablePropertyKind.BorderImageOutset:
      return other.kind === PropertyTablePropertyKind.BorderImageOutset && rectEql_LengthOrNumber(self.value, other.value);
    case PropertyTablePropertyKind.BorderImageRepeat:
      return other.kind === PropertyTablePropertyKind.BorderImageRepeat && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderImageWidth:
      return other.kind === PropertyTablePropertyKind.BorderImageWidth && rectEql_BorderImageSideWidth(self.value, other.value);
    case PropertyTablePropertyKind.BorderImageSlice:
      return other.kind === PropertyTablePropertyKind.BorderImageSlice && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderImage:
      if (other.kind === PropertyTablePropertyKind.BorderImage) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BorderColor:
      return other.kind === PropertyTablePropertyKind.BorderColor && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderStyle:
      return other.kind === PropertyTablePropertyKind.BorderStyle && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderWidth:
      return other.kind === PropertyTablePropertyKind.BorderWidth && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderBlockColor:
      return other.kind === PropertyTablePropertyKind.BorderBlockColor && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderBlockStyle:
      return other.kind === PropertyTablePropertyKind.BorderBlockStyle && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderBlockWidth:
      return other.kind === PropertyTablePropertyKind.BorderBlockWidth && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderInlineColor:
      return other.kind === PropertyTablePropertyKind.BorderInlineColor && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderInlineStyle:
      return other.kind === PropertyTablePropertyKind.BorderInlineStyle && self.value.eql(other.value);
    case PropertyTablePropertyKind.BorderInlineWidth:
      return other.kind === PropertyTablePropertyKind.BorderInlineWidth && self.value.eql(other.value);
    case PropertyTablePropertyKind.Border:
      return other.kind === PropertyTablePropertyKind.Border && genericBorderEql_LineStyle10(self.value, other.value);
    case PropertyTablePropertyKind.BorderTop:
      return other.kind === PropertyTablePropertyKind.BorderTop && genericBorderEql_LineStyle0(self.value, other.value);
    case PropertyTablePropertyKind.BorderBottom:
      return other.kind === PropertyTablePropertyKind.BorderBottom && genericBorderEql_LineStyle2(self.value, other.value);
    case PropertyTablePropertyKind.BorderLeft:
      return other.kind === PropertyTablePropertyKind.BorderLeft && genericBorderEql_LineStyle3(self.value, other.value);
    case PropertyTablePropertyKind.BorderRight:
      return other.kind === PropertyTablePropertyKind.BorderRight && genericBorderEql_LineStyle1(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlock:
      return other.kind === PropertyTablePropertyKind.BorderBlock && genericBorderEql_LineStyle8(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockStart:
      return other.kind === PropertyTablePropertyKind.BorderBlockStart && genericBorderEql_LineStyle4(self.value, other.value);
    case PropertyTablePropertyKind.BorderBlockEnd:
      return other.kind === PropertyTablePropertyKind.BorderBlockEnd && genericBorderEql_LineStyle5(self.value, other.value);
    case PropertyTablePropertyKind.BorderInline:
      return other.kind === PropertyTablePropertyKind.BorderInline && genericBorderEql_LineStyle9(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineStart:
      return other.kind === PropertyTablePropertyKind.BorderInlineStart && genericBorderEql_LineStyle6(self.value, other.value);
    case PropertyTablePropertyKind.BorderInlineEnd:
      return other.kind === PropertyTablePropertyKind.BorderInlineEnd && genericBorderEql_LineStyle7(self.value, other.value);
    case PropertyTablePropertyKind.Outline:
      return other.kind === PropertyTablePropertyKind.Outline && genericBorderEql_OutlineStyle11(self.value, other.value);
    case PropertyTablePropertyKind.OutlineColor:
      return other.kind === PropertyTablePropertyKind.OutlineColor && cssColorEql(self.value, other.value);
    case PropertyTablePropertyKind.OutlineStyle:
      return other.kind === PropertyTablePropertyKind.OutlineStyle && outlineStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.OutlineWidth:
      return other.kind === PropertyTablePropertyKind.OutlineWidth && borderSideWidthEql(self.value, other.value);
    case PropertyTablePropertyKind.FlexDirection:
      if (other.kind === PropertyTablePropertyKind.FlexDirection) {
        const a = self.value;
        const b = other.value;
        return flexDirectionEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexWrap:
      if (other.kind === PropertyTablePropertyKind.FlexWrap) {
        const a = self.value;
        const b = other.value;
        return flexWrapEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexFlow:
      if (other.kind === PropertyTablePropertyKind.FlexFlow) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexGrow:
      if (other.kind === PropertyTablePropertyKind.FlexGrow) {
        const a = self.value;
        const b = other.value;
        return f32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexShrink:
      if (other.kind === PropertyTablePropertyKind.FlexShrink) {
        const a = self.value;
        const b = other.value;
        return f32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexBasis:
      if (other.kind === PropertyTablePropertyKind.FlexBasis) {
        const a = self.value;
        const b = other.value;
        return lengthPercentageOrAutoEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Flex:
      if (other.kind === PropertyTablePropertyKind.Flex) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Order:
      if (other.kind === PropertyTablePropertyKind.Order) {
        const a = self.value;
        const b = other.value;
        return i32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.AlignContent:
      if (other.kind === PropertyTablePropertyKind.AlignContent) {
        const a = self.value;
        const b = other.value;
        return alignContentEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.JustifyContent:
      if (other.kind === PropertyTablePropertyKind.JustifyContent) {
        const a = self.value;
        const b = other.value;
        return justifyContentEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.PlaceContent:
      return other.kind === PropertyTablePropertyKind.PlaceContent && self.value.eql(other.value);
    case PropertyTablePropertyKind.AlignSelf:
      if (other.kind === PropertyTablePropertyKind.AlignSelf) {
        const a = self.value;
        const b = other.value;
        return alignSelfEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.JustifySelf:
      return other.kind === PropertyTablePropertyKind.JustifySelf && justifySelfEql(self.value, other.value);
    case PropertyTablePropertyKind.PlaceSelf:
      return other.kind === PropertyTablePropertyKind.PlaceSelf && self.value.eql(other.value);
    case PropertyTablePropertyKind.AlignItems:
      if (other.kind === PropertyTablePropertyKind.AlignItems) {
        const a = self.value;
        const b = other.value;
        return alignItemsEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.JustifyItems:
      return other.kind === PropertyTablePropertyKind.JustifyItems && justifyItemsEql(self.value, other.value);
    case PropertyTablePropertyKind.PlaceItems:
      return other.kind === PropertyTablePropertyKind.PlaceItems && self.value.eql(other.value);
    case PropertyTablePropertyKind.RowGap:
      return other.kind === PropertyTablePropertyKind.RowGap && gapValueEql(self.value, other.value);
    case PropertyTablePropertyKind.ColumnGap:
      return other.kind === PropertyTablePropertyKind.ColumnGap && gapValueEql(self.value, other.value);
    case PropertyTablePropertyKind.Gap:
      return other.kind === PropertyTablePropertyKind.Gap && self.value.eql(other.value);
    case PropertyTablePropertyKind.BoxOrient:
      if (other.kind === PropertyTablePropertyKind.BoxOrient) {
        const a = self.value;
        const b = other.value;
        return boxOrientEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxDirection:
      if (other.kind === PropertyTablePropertyKind.BoxDirection) {
        const a = self.value;
        const b = other.value;
        return boxDirectionEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxOrdinalGroup:
      if (other.kind === PropertyTablePropertyKind.BoxOrdinalGroup) {
        const a = self.value;
        const b = other.value;
        return i32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxAlign:
      if (other.kind === PropertyTablePropertyKind.BoxAlign) {
        const a = self.value;
        const b = other.value;
        return boxAlignEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxFlex:
      if (other.kind === PropertyTablePropertyKind.BoxFlex) {
        const a = self.value;
        const b = other.value;
        return f32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxFlexGroup:
      if (other.kind === PropertyTablePropertyKind.BoxFlexGroup) {
        const a = self.value;
        const b = other.value;
        return i32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxPack:
      if (other.kind === PropertyTablePropertyKind.BoxPack) {
        const a = self.value;
        const b = other.value;
        return boxPackEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.BoxLines:
      if (other.kind === PropertyTablePropertyKind.BoxLines) {
        const a = self.value;
        const b = other.value;
        return boxLinesEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexPack:
      if (other.kind === PropertyTablePropertyKind.FlexPack) {
        const a = self.value;
        const b = other.value;
        return flexPackEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexOrder:
      if (other.kind === PropertyTablePropertyKind.FlexOrder) {
        const a = self.value;
        const b = other.value;
        return i32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexAlign:
      if (other.kind === PropertyTablePropertyKind.FlexAlign) {
        const a = self.value;
        const b = other.value;
        return boxAlignEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexItemAlign:
      if (other.kind === PropertyTablePropertyKind.FlexItemAlign) {
        const a = self.value;
        const b = other.value;
        return flexItemAlignEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexLinePack:
      if (other.kind === PropertyTablePropertyKind.FlexLinePack) {
        const a = self.value;
        const b = other.value;
        return flexLinePackEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexPositive:
      if (other.kind === PropertyTablePropertyKind.FlexPositive) {
        const a = self.value;
        const b = other.value;
        return f32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexNegative:
      if (other.kind === PropertyTablePropertyKind.FlexNegative) {
        const a = self.value;
        const b = other.value;
        return f32Eql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.FlexPreferredSize:
      if (other.kind === PropertyTablePropertyKind.FlexPreferredSize) {
        const a = self.value;
        const b = other.value;
        return lengthPercentageOrAutoEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MarginTop:
      return other.kind === PropertyTablePropertyKind.MarginTop && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginBottom:
      return other.kind === PropertyTablePropertyKind.MarginBottom && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginLeft:
      return other.kind === PropertyTablePropertyKind.MarginLeft && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginRight:
      return other.kind === PropertyTablePropertyKind.MarginRight && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginBlockStart:
      return other.kind === PropertyTablePropertyKind.MarginBlockStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginBlockEnd:
      return other.kind === PropertyTablePropertyKind.MarginBlockEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginInlineStart:
      return other.kind === PropertyTablePropertyKind.MarginInlineStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginInlineEnd:
      return other.kind === PropertyTablePropertyKind.MarginInlineEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.MarginBlock:
      return other.kind === PropertyTablePropertyKind.MarginBlock && self.value.eql(other.value);
    case PropertyTablePropertyKind.MarginInline:
      return other.kind === PropertyTablePropertyKind.MarginInline && self.value.eql(other.value);
    case PropertyTablePropertyKind.Margin:
      return other.kind === PropertyTablePropertyKind.Margin && self.value.eql(other.value);
    case PropertyTablePropertyKind.PaddingTop:
      return other.kind === PropertyTablePropertyKind.PaddingTop && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingBottom:
      return other.kind === PropertyTablePropertyKind.PaddingBottom && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingLeft:
      return other.kind === PropertyTablePropertyKind.PaddingLeft && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingRight:
      return other.kind === PropertyTablePropertyKind.PaddingRight && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingBlockStart:
      return other.kind === PropertyTablePropertyKind.PaddingBlockStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingBlockEnd:
      return other.kind === PropertyTablePropertyKind.PaddingBlockEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingInlineStart:
      return other.kind === PropertyTablePropertyKind.PaddingInlineStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingInlineEnd:
      return other.kind === PropertyTablePropertyKind.PaddingInlineEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.PaddingBlock:
      return other.kind === PropertyTablePropertyKind.PaddingBlock && self.value.eql(other.value);
    case PropertyTablePropertyKind.PaddingInline:
      return other.kind === PropertyTablePropertyKind.PaddingInline && self.value.eql(other.value);
    case PropertyTablePropertyKind.Padding:
      return other.kind === PropertyTablePropertyKind.Padding && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollMarginTop:
      return other.kind === PropertyTablePropertyKind.ScrollMarginTop && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginBottom:
      return other.kind === PropertyTablePropertyKind.ScrollMarginBottom && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginLeft:
      return other.kind === PropertyTablePropertyKind.ScrollMarginLeft && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginRight:
      return other.kind === PropertyTablePropertyKind.ScrollMarginRight && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginBlockStart:
      return other.kind === PropertyTablePropertyKind.ScrollMarginBlockStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginBlockEnd:
      return other.kind === PropertyTablePropertyKind.ScrollMarginBlockEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginInlineStart:
      return other.kind === PropertyTablePropertyKind.ScrollMarginInlineStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginInlineEnd:
      return other.kind === PropertyTablePropertyKind.ScrollMarginInlineEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollMarginBlock:
      return other.kind === PropertyTablePropertyKind.ScrollMarginBlock && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollMarginInline:
      return other.kind === PropertyTablePropertyKind.ScrollMarginInline && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollMargin:
      return other.kind === PropertyTablePropertyKind.ScrollMargin && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollPaddingTop:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingTop && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingBottom:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingBottom && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingLeft:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingLeft && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingRight:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingRight && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingBlockStart:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingBlockStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingBlockEnd:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingBlockEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingInlineStart:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingInlineStart && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingInlineEnd:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingInlineEnd && lengthPercentageOrAutoEql(self.value, other.value);
    case PropertyTablePropertyKind.ScrollPaddingBlock:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingBlock && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollPaddingInline:
      return other.kind === PropertyTablePropertyKind.ScrollPaddingInline && self.value.eql(other.value);
    case PropertyTablePropertyKind.ScrollPadding:
      return other.kind === PropertyTablePropertyKind.ScrollPadding && self.value.eql(other.value);
    case PropertyTablePropertyKind.FontWeight:
      return other.kind === PropertyTablePropertyKind.FontWeight && fontWeightEql(self.value, other.value);
    case PropertyTablePropertyKind.FontSize:
      return other.kind === PropertyTablePropertyKind.FontSize && fontSizeEql(self.value, other.value);
    case PropertyTablePropertyKind.FontStretch:
      return other.kind === PropertyTablePropertyKind.FontStretch && fontStretchEql(self.value, other.value);
    case PropertyTablePropertyKind.FontFamily:
      return other.kind === PropertyTablePropertyKind.FontFamily && vecEql_FontFamily2(self.value, other.value);
    case PropertyTablePropertyKind.FontStyle:
      return other.kind === PropertyTablePropertyKind.FontStyle && fontStyleEql(self.value, other.value);
    case PropertyTablePropertyKind.FontVariantCaps:
      return other.kind === PropertyTablePropertyKind.FontVariantCaps && fontVariantCapsEql(self.value, other.value);
    case PropertyTablePropertyKind.LineHeight:
      return other.kind === PropertyTablePropertyKind.LineHeight && lineHeightEql(self.value, other.value);
    case PropertyTablePropertyKind.Font:
      return other.kind === PropertyTablePropertyKind.Font && self.value.eql(other.value);
    case PropertyTablePropertyKind.TransitionProperty:
      if (other.kind === PropertyTablePropertyKind.TransitionProperty) {
        const a = self.value;
        const b = other.value;
        return smallListEql_PropertyId12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransitionDuration:
      if (other.kind === PropertyTablePropertyKind.TransitionDuration) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Time12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransitionDelay:
      if (other.kind === PropertyTablePropertyKind.TransitionDelay) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Time12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransitionTimingFunction:
      if (other.kind === PropertyTablePropertyKind.TransitionTimingFunction) {
        const a = self.value;
        const b = other.value;
        return smallListEql_EasingFunction12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Transition:
      if (other.kind === PropertyTablePropertyKind.Transition) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Transition12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Animation:
      if (other.kind === PropertyTablePropertyKind.Animation) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Animation12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.AnimationName:
      if (other.kind === PropertyTablePropertyKind.AnimationName) {
        const a = self.value;
        const b = other.value;
        return smallListEql_AnimationName12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Transform:
      if (other.kind === PropertyTablePropertyKind.Transform) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransformOrigin:
      if (other.kind === PropertyTablePropertyKind.TransformOrigin) {
        const a = self.value;
        const b = other.value;
        return positionEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransformStyle:
      if (other.kind === PropertyTablePropertyKind.TransformStyle) {
        const a = self.value;
        const b = other.value;
        return transformStyleEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TransformBox:
      return other.kind === PropertyTablePropertyKind.TransformBox && transformBoxEql(self.value, other.value);
    case PropertyTablePropertyKind.BackfaceVisibility:
      if (other.kind === PropertyTablePropertyKind.BackfaceVisibility) {
        const a = self.value;
        const b = other.value;
        return backfaceVisibilityEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Perspective:
      if (other.kind === PropertyTablePropertyKind.Perspective) {
        const a = self.value;
        const b = other.value;
        return perspectiveEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.PerspectiveOrigin:
      if (other.kind === PropertyTablePropertyKind.PerspectiveOrigin) {
        const a = self.value;
        const b = other.value;
        return positionEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.Translate:
      return other.kind === PropertyTablePropertyKind.Translate && translateEql(self.value, other.value);
    case PropertyTablePropertyKind.Rotate:
      return other.kind === PropertyTablePropertyKind.Rotate && rotateEql(self.value, other.value);
    case PropertyTablePropertyKind.Scale:
      return other.kind === PropertyTablePropertyKind.Scale && scaleEql(self.value, other.value);
    case PropertyTablePropertyKind.TextDecorationColor:
      if (other.kind === PropertyTablePropertyKind.TextDecorationColor) {
        const a = self.value;
        const b = other.value;
        return cssColorEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TextEmphasisColor:
      if (other.kind === PropertyTablePropertyKind.TextEmphasisColor) {
        const a = self.value;
        const b = other.value;
        return cssColorEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.TextShadow:
      return other.kind === PropertyTablePropertyKind.TextShadow && smallListEql_TextShadow12(self.value, other.value);
    case PropertyTablePropertyKind.Direction:
      return other.kind === PropertyTablePropertyKind.Direction && directionEql(self.value, other.value);
    case PropertyTablePropertyKind.Composes:
      return other.kind === PropertyTablePropertyKind.Composes && self.value.eqlComposes(other.value);
    case PropertyTablePropertyKind.MaskImage:
      if (other.kind === PropertyTablePropertyKind.MaskImage) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Image12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskMode:
      return other.kind === PropertyTablePropertyKind.MaskMode && smallListEql_MaskMode12(self.value, other.value);
    case PropertyTablePropertyKind.MaskRepeat:
      if (other.kind === PropertyTablePropertyKind.MaskRepeat) {
        const a = self.value;
        const b = other.value;
        return smallListEql_BackgroundRepeat12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskPositionX:
      if (other.kind === PropertyTablePropertyKind.MaskPositionX) {
        const a = self.value;
        const b = other.value;
        return smallListEql_PositionComponentHorizontalPositionKeyword12(a, b);
      }
      break;
    case PropertyTablePropertyKind.MaskPositionY:
      if (other.kind === PropertyTablePropertyKind.MaskPositionY) {
        const a = self.value;
        return smallListEql_PositionComponentVerticalPositionKeyword12(a, other.value);
      }
      break;
    case PropertyTablePropertyKind.MaskPosition:
      if (other.kind === PropertyTablePropertyKind.MaskPosition) {
        const a = self.value;
        const b = other.value;
        return smallListEql_PropertiesPositionPosition12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskClip:
      if (other.kind === PropertyTablePropertyKind.MaskClip) {
        const a = self.value;
        const b = other.value;
        return smallListEql_MaskClip12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskOrigin:
      if (other.kind === PropertyTablePropertyKind.MaskOrigin) {
        const a = self.value;
        const b = other.value;
        return smallListEql_GeometryBox12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskSize:
      if (other.kind === PropertyTablePropertyKind.MaskSize) {
        const a = self.value;
        const b = other.value;
        return smallListEql_BackgroundSize12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskComposite:
      return other.kind === PropertyTablePropertyKind.MaskComposite && smallListEql_MaskComposite12(self.value, other.value);
    case PropertyTablePropertyKind.MaskType:
      return other.kind === PropertyTablePropertyKind.MaskType && maskTypeEql(self.value, other.value);
    case PropertyTablePropertyKind.Mask:
      if (other.kind === PropertyTablePropertyKind.Mask) {
        const a = self.value;
        const b = other.value;
        return smallListEql_Mask12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBorderSource:
      return other.kind === PropertyTablePropertyKind.MaskBorderSource && imageEql(self.value, other.value);
    case PropertyTablePropertyKind.MaskBorderMode:
      return other.kind === PropertyTablePropertyKind.MaskBorderMode && maskBorderModeEql(self.value, other.value);
    case PropertyTablePropertyKind.MaskBorderSlice:
      return other.kind === PropertyTablePropertyKind.MaskBorderSlice && self.value.eql(other.value);
    case PropertyTablePropertyKind.MaskBorderWidth:
      return other.kind === PropertyTablePropertyKind.MaskBorderWidth && rectEql_BorderImageSideWidth(self.value, other.value);
    case PropertyTablePropertyKind.MaskBorderOutset:
      return other.kind === PropertyTablePropertyKind.MaskBorderOutset && rectEql_LengthOrNumber(self.value, other.value);
    case PropertyTablePropertyKind.MaskBorderRepeat:
      return other.kind === PropertyTablePropertyKind.MaskBorderRepeat && self.value.eql(other.value);
    case PropertyTablePropertyKind.MaskBorder:
      return other.kind === PropertyTablePropertyKind.MaskBorder && self.value.eql(other.value);
    case PropertyTablePropertyKind.WebKitMaskComposite:
      return other.kind === PropertyTablePropertyKind.WebKitMaskComposite && smallListEql_WebKitMaskComposite12(self.value, other.value);
    case PropertyTablePropertyKind.MaskSourceType:
      if (other.kind === PropertyTablePropertyKind.MaskSourceType) {
        const a = self.value;
        const b = other.value;
        return smallListEql_WebKitMaskSourceType12(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImage:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImage) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImageSource:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImageSource) {
        const a = self.value;
        const b = other.value;
        return imageEql(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImageSlice:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImageSlice) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImageWidth:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImageWidth) {
        const a = self.value;
        const b = other.value;
        return rectEql_BorderImageSideWidth(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImageOutset:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImageOutset) {
        const a = self.value;
        const b = other.value;
        return rectEql_LengthOrNumber(a[0], b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.MaskBoxImageRepeat:
      if (other.kind === PropertyTablePropertyKind.MaskBoxImageRepeat) {
        const a = self.value;
        const b = other.value;
        return a[0].eql(b[0]) && a[1] === b[1];
      }
      break;
    case PropertyTablePropertyKind.ColorScheme:
      return other.kind === PropertyTablePropertyKind.ColorScheme && vendorPrefixEql(self.value, other.value);
    case PropertyTablePropertyKind.ViewTransitionName:
      return other.kind === PropertyTablePropertyKind.ViewTransitionName && viewTransitionNameEql(self.value, other.value);
    case PropertyTablePropertyKind.ViewTransitionClass:
      return other.kind === PropertyTablePropertyKind.ViewTransitionClass && noneOrCustomIdentListEql(self.value, other.value);
    case PropertyTablePropertyKind.ViewTransitionGroup:
      return other.kind === PropertyTablePropertyKind.ViewTransitionGroup && viewTransitionGroupEql(self.value, other.value);
    case PropertyTablePropertyKind.All:
      return other.kind === PropertyTablePropertyKind.All;
    case PropertyTablePropertyKind.Unparsed:
      return other.kind === PropertyTablePropertyKind.Unparsed && self.value.eql(other.value);
    case PropertyTablePropertyKind.Custom:
      return other.kind === PropertyTablePropertyKind.Custom && self.value.eql(other.value);
  }
  return false;
}

/** A fully consumed `T`. One instantiation per value type, not one inlined copy per property. */
function parseValue<T_>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  parseWithOptions: (input: Pinned<Parser>, given: Pinned<ParserOptions>) => T_,
): T_ | null {
  let value: T_ | null;
  try {
    value = parseWithOptions(input, options);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    value = null;
  }
  if (value === null) return null;
  const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
  return !(result2 instanceof ThrownParseErrorParserError) ? value : null;
}

/** A fully consumed `T`. One instantiation per value type, not one inlined copy per property. */
function parseValue2<T_>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  parseWithOptions: (input: Pinned<Parser>, options: Pinned<ParserOptions>) => Inline<T_>,
): T_ | null {
  let value: T_ | null;
  try {
    value = parseWithOptions(input, options);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    value = null;
  }
  if (value === null) return null;
  const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
  return !(result2 instanceof ThrownParseErrorParserError) ? value : null;
}

/** `parseValue` for a property whose lengths and percentages have the range `[0,∞]`. */
function parseNonNegative<T_, TClass extends { parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): T_ }>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  classOfT: TClass,
): T_ | null {
  let value: T_ | null;
  try {
    value = input.parseWithNonNegative_2<T_>(true, i => classOfT.parseWithOptions(i, options));
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    value = null;
  }
  if (value === null) return null;
  const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
  return !(result2 instanceof ThrownParseErrorParserError) ? value : null;
}

/** `parseValue` for a property whose lengths and percentages have the range `[0,∞]`. */
function parseNonNegative2<T_>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  parseWithOptions: (input: Pinned<Parser>, given: Pinned<ParserOptions>) => T_,
): T_ | null {
  let value: T_ | null;
  try {
    value = input.parseWithNonNegative<T_>(true, i => parseWithOptions(i, options));
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    value = null;
  }
  if (value === null) return null;
  const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
  return !(result2 instanceof ThrownParseErrorParserError) ? value : null;
}

/** `composes` outside a CSS module: parsing it would import the file it names. */
function leaveUnparsed(given: Pinned<Parser>, given2: Pinned<ParserOptions>): Pinned<Composes> | null {
  return null;
}

export function propertyIdEq(self: PropertyId, other: PropertyId): boolean {
  "use inline";
  if (self.kind === PropertyIdKind.Custom && other.kind === PropertyIdKind.Custom) return customPropertyNameEql(self.value, other.value);
  return propertyIdTag(self) === propertyIdTag(other) && propertyIdPrefix(self) === propertyIdPrefix(other);
}

export function propertyIdHash(self: PropertyId, h: Pinned<Wyhash>): void {
  "use inline";
  h.write(bytesOf16(propertyIdTag(self)));
  if (self.kind === PropertyIdKind.Custom) {
    const name = self.value;
    h.write(customPropertyNameAsStr(name));
  }
}

/** The name without a vendor prefix. */
export function propertyIdName(self: PropertyId): Bytes {
  if (self.kind === PropertyIdKind.Custom) return customPropertyNameAsStr(self.value);
  return propertyIdTagName(propertyIdTag(self));
}

/** Empty for a property that has no prefixed form. */
export function propertyIdPrefix(self: PropertyId): VendorPrefix {
  switch (self.kind) {
    case PropertyIdKind.BackgroundClip:
    case PropertyIdKind.BoxShadow:
    case PropertyIdKind.BoxSizing:
    case PropertyIdKind.TextOverflow:
    case PropertyIdKind.BorderTopLeftRadius:
    case PropertyIdKind.BorderTopRightRadius:
    case PropertyIdKind.BorderBottomLeftRadius:
    case PropertyIdKind.BorderBottomRightRadius:
    case PropertyIdKind.BorderRadius:
    case PropertyIdKind.BorderImage:
    case PropertyIdKind.FlexDirection:
    case PropertyIdKind.FlexWrap:
    case PropertyIdKind.FlexFlow:
    case PropertyIdKind.FlexGrow:
    case PropertyIdKind.FlexShrink:
    case PropertyIdKind.FlexBasis:
    case PropertyIdKind.Flex:
    case PropertyIdKind.Order:
    case PropertyIdKind.AlignContent:
    case PropertyIdKind.JustifyContent:
    case PropertyIdKind.AlignSelf:
    case PropertyIdKind.AlignItems:
    case PropertyIdKind.BoxOrient:
    case PropertyIdKind.BoxDirection:
    case PropertyIdKind.BoxOrdinalGroup:
    case PropertyIdKind.BoxAlign:
    case PropertyIdKind.BoxFlex:
    case PropertyIdKind.BoxFlexGroup:
    case PropertyIdKind.BoxPack:
    case PropertyIdKind.BoxLines:
    case PropertyIdKind.FlexPack:
    case PropertyIdKind.FlexOrder:
    case PropertyIdKind.FlexAlign:
    case PropertyIdKind.FlexItemAlign:
    case PropertyIdKind.FlexLinePack:
    case PropertyIdKind.FlexPositive:
    case PropertyIdKind.FlexNegative:
    case PropertyIdKind.FlexPreferredSize:
    case PropertyIdKind.TransitionProperty:
    case PropertyIdKind.TransitionDuration:
    case PropertyIdKind.TransitionDelay:
    case PropertyIdKind.TransitionTimingFunction:
    case PropertyIdKind.Transition:
    case PropertyIdKind.Animation:
    case PropertyIdKind.AnimationName:
    case PropertyIdKind.Transform:
    case PropertyIdKind.TransformOrigin:
    case PropertyIdKind.TransformStyle:
    case PropertyIdKind.BackfaceVisibility:
    case PropertyIdKind.Perspective:
    case PropertyIdKind.PerspectiveOrigin:
    case PropertyIdKind.TextDecorationColor:
    case PropertyIdKind.TextEmphasisColor:
    case PropertyIdKind.MaskImage:
    case PropertyIdKind.MaskRepeat:
    case PropertyIdKind.MaskPosition:
    case PropertyIdKind.MaskClip:
    case PropertyIdKind.MaskOrigin:
    case PropertyIdKind.MaskSize:
    case PropertyIdKind.Mask:
    case PropertyIdKind.MaskSourceType:
    case PropertyIdKind.MaskBoxImage:
    case PropertyIdKind.MaskBoxImageSource:
    case PropertyIdKind.MaskBoxImageSlice:
    case PropertyIdKind.MaskBoxImageWidth:
    case PropertyIdKind.MaskBoxImageOutset:
    case PropertyIdKind.MaskBoxImageRepeat:
      return self.value;
    default:
      return 0;
  }
}

export function propertyIdWithPrefix(self: PropertyId, pre: VendorPrefix): PropertyId {
  switch (self.kind) {
    case PropertyIdKind.BackgroundClip:
      return { kind: PropertyIdKind.BackgroundClip, value: pre };
    case PropertyIdKind.BoxShadow:
      return { kind: PropertyIdKind.BoxShadow, value: pre };
    case PropertyIdKind.BoxSizing:
      return { kind: PropertyIdKind.BoxSizing, value: pre };
    case PropertyIdKind.TextOverflow:
      return { kind: PropertyIdKind.TextOverflow, value: pre };
    case PropertyIdKind.BorderTopLeftRadius:
      return { kind: PropertyIdKind.BorderTopLeftRadius, value: pre };
    case PropertyIdKind.BorderTopRightRadius:
      return { kind: PropertyIdKind.BorderTopRightRadius, value: pre };
    case PropertyIdKind.BorderBottomLeftRadius:
      return { kind: PropertyIdKind.BorderBottomLeftRadius, value: pre };
    case PropertyIdKind.BorderBottomRightRadius:
      return { kind: PropertyIdKind.BorderBottomRightRadius, value: pre };
    case PropertyIdKind.BorderRadius:
      return { kind: PropertyIdKind.BorderRadius, value: pre };
    case PropertyIdKind.BorderImage:
      return { kind: PropertyIdKind.BorderImage, value: pre };
    case PropertyIdKind.FlexDirection:
      return { kind: PropertyIdKind.FlexDirection, value: pre };
    case PropertyIdKind.FlexWrap:
      return { kind: PropertyIdKind.FlexWrap, value: pre };
    case PropertyIdKind.FlexFlow:
      return { kind: PropertyIdKind.FlexFlow, value: pre };
    case PropertyIdKind.FlexGrow:
      return { kind: PropertyIdKind.FlexGrow, value: pre };
    case PropertyIdKind.FlexShrink:
      return { kind: PropertyIdKind.FlexShrink, value: pre };
    case PropertyIdKind.FlexBasis:
      return { kind: PropertyIdKind.FlexBasis, value: pre };
    case PropertyIdKind.Flex:
      return { kind: PropertyIdKind.Flex, value: pre };
    case PropertyIdKind.Order:
      return { kind: PropertyIdKind.Order, value: pre };
    case PropertyIdKind.AlignContent:
      return { kind: PropertyIdKind.AlignContent, value: pre };
    case PropertyIdKind.JustifyContent:
      return { kind: PropertyIdKind.JustifyContent, value: pre };
    case PropertyIdKind.AlignSelf:
      return { kind: PropertyIdKind.AlignSelf, value: pre };
    case PropertyIdKind.AlignItems:
      return { kind: PropertyIdKind.AlignItems, value: pre };
    case PropertyIdKind.BoxOrient:
      return { kind: PropertyIdKind.BoxOrient, value: pre };
    case PropertyIdKind.BoxDirection:
      return { kind: PropertyIdKind.BoxDirection, value: pre };
    case PropertyIdKind.BoxOrdinalGroup:
      return { kind: PropertyIdKind.BoxOrdinalGroup, value: pre };
    case PropertyIdKind.BoxAlign:
      return { kind: PropertyIdKind.BoxAlign, value: pre };
    case PropertyIdKind.BoxFlex:
      return { kind: PropertyIdKind.BoxFlex, value: pre };
    case PropertyIdKind.BoxFlexGroup:
      return { kind: PropertyIdKind.BoxFlexGroup, value: pre };
    case PropertyIdKind.BoxPack:
      return { kind: PropertyIdKind.BoxPack, value: pre };
    case PropertyIdKind.BoxLines:
      return { kind: PropertyIdKind.BoxLines, value: pre };
    case PropertyIdKind.FlexPack:
      return { kind: PropertyIdKind.FlexPack, value: pre };
    case PropertyIdKind.FlexOrder:
      return { kind: PropertyIdKind.FlexOrder, value: pre };
    case PropertyIdKind.FlexAlign:
      return { kind: PropertyIdKind.FlexAlign, value: pre };
    case PropertyIdKind.FlexItemAlign:
      return { kind: PropertyIdKind.FlexItemAlign, value: pre };
    case PropertyIdKind.FlexLinePack:
      return { kind: PropertyIdKind.FlexLinePack, value: pre };
    case PropertyIdKind.FlexPositive:
      return { kind: PropertyIdKind.FlexPositive, value: pre };
    case PropertyIdKind.FlexNegative:
      return { kind: PropertyIdKind.FlexNegative, value: pre };
    case PropertyIdKind.FlexPreferredSize:
      return { kind: PropertyIdKind.FlexPreferredSize, value: pre };
    case PropertyIdKind.TransitionProperty:
      return { kind: PropertyIdKind.TransitionProperty, value: pre };
    case PropertyIdKind.TransitionDuration:
      return { kind: PropertyIdKind.TransitionDuration, value: pre };
    case PropertyIdKind.TransitionDelay:
      return { kind: PropertyIdKind.TransitionDelay, value: pre };
    case PropertyIdKind.TransitionTimingFunction:
      return { kind: PropertyIdKind.TransitionTimingFunction, value: pre };
    case PropertyIdKind.Transition:
      return { kind: PropertyIdKind.Transition, value: pre };
    case PropertyIdKind.Animation:
      return { kind: PropertyIdKind.Animation, value: pre };
    case PropertyIdKind.AnimationName:
      return { kind: PropertyIdKind.AnimationName, value: pre };
    case PropertyIdKind.Transform:
      return { kind: PropertyIdKind.Transform, value: pre };
    case PropertyIdKind.TransformOrigin:
      return { kind: PropertyIdKind.TransformOrigin, value: pre };
    case PropertyIdKind.TransformStyle:
      return { kind: PropertyIdKind.TransformStyle, value: pre };
    case PropertyIdKind.BackfaceVisibility:
      return { kind: PropertyIdKind.BackfaceVisibility, value: pre };
    case PropertyIdKind.Perspective:
      return { kind: PropertyIdKind.Perspective, value: pre };
    case PropertyIdKind.PerspectiveOrigin:
      return { kind: PropertyIdKind.PerspectiveOrigin, value: pre };
    case PropertyIdKind.TextDecorationColor:
      return { kind: PropertyIdKind.TextDecorationColor, value: pre };
    case PropertyIdKind.TextEmphasisColor:
      return { kind: PropertyIdKind.TextEmphasisColor, value: pre };
    case PropertyIdKind.MaskImage:
      return { kind: PropertyIdKind.MaskImage, value: pre };
    case PropertyIdKind.MaskRepeat:
      return { kind: PropertyIdKind.MaskRepeat, value: pre };
    case PropertyIdKind.MaskPosition:
      return { kind: PropertyIdKind.MaskPosition, value: pre };
    case PropertyIdKind.MaskClip:
      return { kind: PropertyIdKind.MaskClip, value: pre };
    case PropertyIdKind.MaskOrigin:
      return { kind: PropertyIdKind.MaskOrigin, value: pre };
    case PropertyIdKind.MaskSize:
      return { kind: PropertyIdKind.MaskSize, value: pre };
    case PropertyIdKind.Mask:
      return { kind: PropertyIdKind.Mask, value: pre };
    case PropertyIdKind.MaskSourceType:
      return { kind: PropertyIdKind.MaskSourceType, value: pre };
    case PropertyIdKind.MaskBoxImage:
      return { kind: PropertyIdKind.MaskBoxImage, value: pre };
    case PropertyIdKind.MaskBoxImageSource:
      return { kind: PropertyIdKind.MaskBoxImageSource, value: pre };
    case PropertyIdKind.MaskBoxImageSlice:
      return { kind: PropertyIdKind.MaskBoxImageSlice, value: pre };
    case PropertyIdKind.MaskBoxImageWidth:
      return { kind: PropertyIdKind.MaskBoxImageWidth, value: pre };
    case PropertyIdKind.MaskBoxImageOutset:
      return { kind: PropertyIdKind.MaskBoxImageOutset, value: pre };
    case PropertyIdKind.MaskBoxImageRepeat:
      return { kind: PropertyIdKind.MaskBoxImageRepeat, value: pre };
    default:
      return self;
  }
}

export function propertyIdAddPrefix(self: Ref<PropertyId>, pre: u8): void {
  self.value = propertyIdWithPrefix(self.value, propertyIdPrefix(self.value) | pre);
}

export function propertyIdSetPrefixesForTargets(self: One<PropertyId>, targets: Pinned<Targets>): void {
  const feature = propertyIdTagPrefixFeature(propertyIdTag(self[0]));
  if (feature !== null) self[0] = propertyIdWithPrefix(self[0], targets.prefixes(propertyIdPrefix(self[0]), feature));
}

export function propertyIdToCss(self: PropertyId, dest: Pinned<Printer>): true | ThrownPrintErr {
  const name = propertyIdName(self);
  const prefix = vendorPrefixOrNone(propertyIdPrefix(self));
  const all = pinned(new Buf());
  for (const item of VENDOR_PREFIX_FIELDS) {
    if ((prefix & item) !== item) continue;
    all.push(item);
  }
  return dest.writeSeparated(
    all.bytes(),
    d => {
      const delim = d.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return true;
    },
    (d: Pinned<Printer>, p: VendorPrefix): true | ThrownPrintErr => {
      const result = vendorPrefixToCss(p, d);
      if (result instanceof ThrownPrintErr) return result;
      if (self.kind === PropertyIdKind.Custom) {
        const serializeIdentifier = d.serializeIdentifier(name);
        if (serializeIdentifier instanceof ThrownPrintErr) return serializeIdentifier;
        return true;
      }
      const writeStr = d.writeStr(name);
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      return true;
    },
  );
}

export function propertyIdParse(input: Pinned<Parser>): PropertyId {
  "use inline";
  const name = input.expectIdent();
  // `transition-property: unset` is the css-wide keyword, not a property of that name.
  if (isReservedCustomIdent(name)) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  return propertyIdFromString(name);
}

export function propertyIdFromString(name: Bytes): PropertyId {
  const [prefix, unprefixed] = vendorPrefixStripFrom(name);
  return propertyIdFromNameAndPrefix(unprefixed, prefix) ?? { kind: PropertyIdKind.Custom, value: customPropertyNameFromStr(name) };
}

export function propertyIsAll(self: PropertyTableProperty): boolean {
  "use inline";
  return eqlCaseInsensitiveAsciiCheckLength(propertyIdName(propertyPropertyId(self)), letters("all"));
}

/** An `all` with a value that browsers take. */
export function propertyResetsAll(self: PropertyTableProperty): boolean {
  return (
    propertyIsAll(self) &&
    (self.kind !== PropertyTablePropertyKind.Custom || self.value.value.hasVarOrEnv() || self.value.value.isAnyKeyword(RESETS_ALL_TABLE))
  );
}

/** Does not look through `Unparsed`: the tag says which payload `self` has. */
export function propertyVariantTag(self: PropertyTableProperty): PropertyIdTag {
  "use inline";
  if (self.kind === PropertyTablePropertyKind.Unparsed) return PropertyIdTag.Unparsed;
  if (self.kind === PropertyTablePropertyKind.Custom) return PropertyIdTag.Custom;
  return propertyIdTag(propertyPropertyId(self));
}

export function propertyToCss(self: PropertyTableProperty, dest: Pinned<Printer>, important: boolean): true | ThrownPrintErr {
  if (self.kind === PropertyTablePropertyKind.Custom) {
    const custom = self.value;
    const result = customPropertyNameToCss(custom.name, dest);
    if (result instanceof ThrownPrintErr) return result;
    return propertyAfterNameToCss(self, dest, important);
  }
  const id = propertyPropertyId(self);
  const name = propertyIdName(id);
  const prefix = vendorPrefixOrNone(propertyIdPrefix(id));
  const all = pinned(new Buf());
  for (const item of VENDOR_PREFIX_FIELDS) {
    if ((prefix & item) !== item) continue;
    all.push(item);
  }
  return dest.writeSeparated<Bytes, u8>(
    all.bytes(),
    d => {
      const writeChar = d.writeChar(ch(";"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const newline = d.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      return true;
    },
    (d, p) => {
      const result = vendorPrefixToCss(p, d);
      if (result instanceof ThrownPrintErr) return result;
      const writeStr = d.writeStr(name);
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const afterName = propertyAfterNameToCss(self, d, important);
      if (afterName instanceof ThrownPrintErr) return afterName;
      return true;
    },
  );
}

/** Out of line it absorbs `value_to_css` and every declaration pays for the larger frame. */
function propertyAfterNameToCss(self: PropertyTableProperty, dest: Pinned<Printer>, important: boolean): true | ThrownPrintErr {
  "use inline";
  const result = dest.delim(ch(":"), false);
  if (result instanceof ThrownPrintErr) return result;
  const destValueToCss = propertyValueToCss(self, dest);
  if (destValueToCss instanceof ThrownPrintErr) return destValueToCss;
  if (important) {
    const whitespace = dest.whitespace();
    if (whitespace instanceof ThrownPrintErr) return whitespace;
    const writeStr = dest.writeStr(letters("!important"));
    if (writeStr instanceof ThrownPrintErr) return writeStr;
  }
  return true;
}
