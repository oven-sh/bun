"use on demand";
"use among threads";
import {
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_NONE,
  VENDOR_PREFIX_O,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
} from "./index.ts";
import type { Browsers } from "./targets.ts";

/** CSS features that may require a vendor prefix on one or more browsers. */
export const enum Feature {
  AlignContent,
  AlignItems,
  AlignSelf,
  Animation,
  AnimationDelay,
  AnimationDirection,
  AnimationDuration,
  AnimationFillMode,
  AnimationIterationCount,
  AnimationName,
  AnimationPlayState,
  AnimationTimingFunction,
  AnyPseudo,
  Appearance,
  AtKeyframes,
  AtResolution,
  AtViewport,
  BackdropFilter,
  BackfaceVisibility,
  BackgroundClip,
  BackgroundOrigin,
  BackgroundSize,
  BorderBlockEnd,
  BorderBlockStart,
  BorderBottomLeftRadius,
  BorderBottomRightRadius,
  BorderImage,
  BorderInlineEnd,
  BorderInlineStart,
  BorderRadius,
  BorderTopLeftRadius,
  BorderTopRightRadius,
  BoxDecorationBreak,
  BoxShadow,
  BoxSizing,
  BreakAfter,
  BreakBefore,
  BreakInside,
  Calc,
  ClipPath,
  ColorAdjust,
  ColumnCount,
  ColumnFill,
  ColumnGap,
  ColumnRule,
  ColumnRuleColor,
  ColumnRuleStyle,
  ColumnRuleWidth,
  ColumnSpan,
  ColumnWidth,
  Columns,
  CrossFade,
  DisplayFlex,
  DisplayGrid,
  Element,
  Fill,
  FillAvailable,
  Filter,
  FilterFunction,
  FitContent,
  Flex,
  FlexBasis,
  FlexDirection,
  FlexFlow,
  FlexGrow,
  FlexShrink,
  FlexWrap,
  FlowFrom,
  FlowInto,
  FontFeatureSettings,
  FontKerning,
  FontLanguageOverride,
  FontVariantLigatures,
  Grab,
  Grabbing,
  GridArea,
  GridColumn,
  GridColumnAlign,
  GridColumnEnd,
  GridColumnStart,
  GridRow,
  GridRowAlign,
  GridRowEnd,
  GridRowStart,
  GridTemplate,
  GridTemplateAreas,
  GridTemplateColumns,
  GridTemplateRows,
  Hyphens,
  ImageRendering,
  ImageSet,
  InlineFlex,
  InlineGrid,
  Isolate,
  IsolateOverride,
  JustifyContent,
  LinearGradient,
  MarginBlockEnd,
  MarginBlockStart,
  MarginInlineEnd,
  MarginInlineStart,
  Mask,
  MaskBorder,
  MaskBorderOutset,
  MaskBorderRepeat,
  MaskBorderSlice,
  MaskBorderSource,
  MaskBorderWidth,
  MaskClip,
  MaskComposite,
  MaskImage,
  MaskOrigin,
  MaskPosition,
  MaskRepeat,
  MaskSize,
  MaxContent,
  MinContent,
  ObjectFit,
  ObjectPosition,
  Order,
  OverscrollBehavior,
  PaddingBlockEnd,
  PaddingBlockStart,
  PaddingInlineEnd,
  PaddingInlineStart,
  Perspective,
  PerspectiveOrigin,
  Pixelated,
  PlaceSelf,
  Plaintext,
  PrintColorAdjust,
  PseudoClassAnyLink,
  PseudoClassAutofill,
  PseudoClassFullscreen,
  PseudoClassPlaceholderShown,
  PseudoClassReadOnly,
  PseudoClassReadWrite,
  PseudoElementBackdrop,
  PseudoElementFileSelectorButton,
  PseudoElementPlaceholder,
  PseudoElementSelection,
  RadialGradient,
  RegionFragment,
  RepeatingLinearGradient,
  RepeatingRadialGradient,
  ScrollSnapCoordinate,
  ScrollSnapDestination,
  ScrollSnapPointsX,
  ScrollSnapPointsY,
  ScrollSnapType,
  ShapeImageThreshold,
  ShapeMargin,
  ShapeOutside,
  Sticky,
  Stretch,
  TabSize,
  TextAlignLast,
  TextDecoration,
  TextDecorationColor,
  TextDecorationLine,
  TextDecorationSkip,
  TextDecorationSkipInk,
  TextDecorationStyle,
  TextEmphasis,
  TextEmphasisColor,
  TextEmphasisPosition,
  TextEmphasisStyle,
  TextOrientation,
  TextOverflow,
  TextSizeAdjust,
  TextSpacing,
  TouchAction,
  Transform,
  TransformOrigin,
  TransformStyle,
  Transition,
  TransitionDelay,
  TransitionDuration,
  TransitionProperty,
  TransitionTimingFunction,
  UserSelect,
  WritingMode,
  ZoomIn,
  ZoomOut,
}

export function featurePrefixesFor(self: Feature, browsers: Browsers): VendorPrefix {
  let prefixes: VendorPrefix = VENDOR_PREFIX_NONE;
  switch (self) {
    case Feature.BorderRadius:
    case Feature.BorderTopLeftRadius:
    case Feature.BorderTopRightRadius:
    case Feature.BorderBottomRightRadius:
    case Feature.BorderBottomLeftRadius: {
      const version = browsers.android;
      if (version !== null && version <= 0x20100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x20000 && version2 <= 0x30600) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 <= 0x30200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x30100 && version4 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BoxShadow: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x30000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30500 && version2 <= 0x30600) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x30100 && version4 <= 0x50000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Animation:
    case Feature.AnimationName:
    case Feature.AnimationDuration:
    case Feature.AnimationDelay:
    case Feature.AnimationDirection:
    case Feature.AnimationFillMode:
    case Feature.AnimationIterationCount:
    case Feature.AnimationPlayState:
    case Feature.AnimationTimingFunction:
    case Feature.AtKeyframes: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x2a0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x50000 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null) {
        if (version4 === 0xc0000) prefixes |= VENDOR_PREFIX_O;
        if (version4 >= 0xf0000 && version4 <= 0x1d0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      }
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Transition:
    case Feature.TransitionProperty:
    case Feature.TransitionDuration:
    case Feature.TransitionDelay:
    case Feature.TransitionTimingFunction: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x40000 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xa0000 && version4 <= 0xc0000) prefixes |= VENDOR_PREFIX_O;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x30100 && version5 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Transform:
    case Feature.TransformOrigin: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x230000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30500 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.ie;
      if (version3 !== null && version3 <= 0x90000) prefixes |= VENDOR_PREFIX_MS;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x30200 && version4 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null) {
        if (version5 >= 0xa0500 && version5 <= 0xc0000) prefixes |= VENDOR_PREFIX_O;
        if (version5 >= 0xf0000 && version5 <= 0x160000) prefixes |= VENDOR_PREFIX_WEBKIT;
      }
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x30100 && version6 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Perspective:
    case Feature.PerspectiveOrigin:
    case Feature.TransformStyle: {
      const version = browsers.android;
      if (version !== null && version >= 0x30000 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0xc0000 && browsersVersion <= 0x230000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0xa0000 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x160000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BackfaceVisibility: {
      const version = browsers.android;
      if (version !== null && version >= 0x30000 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0xc0000 && browsersVersion <= 0x230000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0xa0000 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x160000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.LinearGradient:
    case Feature.RepeatingLinearGradient:
    case Feature.RadialGradient:
    case Feature.RepeatingRadialGradient: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30600 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xb0100 && version4 <= 0xc0000) prefixes |= VENDOR_PREFIX_O;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BoxSizing: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x30000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x20000 && version2 <= 0x1c0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x30100 && version4 <= 0x50000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Filter: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x120000 && browsersVersion <= 0x340000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x60000 && version2 <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x270000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x60000 && version4 <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x60200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.FilterFunction: {
      const version = browsers.iosSaf;
      if (version !== null && version >= 0x90000 && version <= 0x90300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.safari;
      if (browsersVersion !== null && browsersVersion <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BackdropFilter: {
      const version = browsers.edge;
      if (version !== null && version >= 0x110000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.iosSaf;
      if (browsersVersion !== null && browsersVersion >= 0x90000 && browsersVersion <= 0x110600) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.safari;
      if (version2 !== null && version2 >= 0x90000 && version2 <= 0x110600) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Element: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x20000 && version <= 0x840000) prefixes |= VENDOR_PREFIX_MOZ;
      break;
    }
    case Feature.Columns:
    case Feature.ColumnWidth:
    case Feature.ColumnGap:
    case Feature.ColumnRule:
    case Feature.ColumnRuleColor:
    case Feature.ColumnRuleWidth:
    case Feature.ColumnCount:
    case Feature.ColumnRuleStyle:
    case Feature.ColumnSpan:
    case Feature.ColumnFill: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x310000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x20000 && version2 <= 0x330000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x240000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x30100 && version5 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BreakBefore:
    case Feature.BreakAfter:
    case Feature.BreakInside: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x310000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x30200 && version2 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x240000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x30100 && version4 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.UserSelect: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x350000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0xc0000 && version2 <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.firefox;
      if (version3 !== null && version3 >= 0x20000 && version3 <= 0x440000) prefixes |= VENDOR_PREFIX_MOZ;
      const version4 = browsers.ie;
      if (version4 !== null && version4 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version5 = browsers.iosSaf;
      if (version5 !== null && version5 >= 0x30200 && version5 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.opera;
      if (version6 !== null && version6 >= 0xf0000 && version6 <= 0x280000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.safari;
      if (version7 !== null && version7 >= 0x30100 && version7 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version8 = browsers.samsung;
      if (version8 !== null && version8 >= 0x40000 && version8 <= 0x50000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.DisplayFlex:
    case Feature.InlineFlex:
    case Feature.Flex:
    case Feature.FlexGrow:
    case Feature.FlexShrink:
    case Feature.FlexBasis:
    case Feature.FlexDirection:
    case Feature.FlexWrap:
    case Feature.FlexFlow:
    case Feature.JustifyContent:
    case Feature.Order:
    case Feature.AlignItems:
    case Feature.AlignSelf:
    case Feature.AlignContent: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x1c0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x20000 && version2 <= 0x150000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.ie;
      if (version3 !== null && version3 === 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x30200 && version4 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000 && version5 <= 0x100000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x30100 && version6 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Calc: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x130000 && version <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.safari;
      if (version3 !== null && version3 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BackgroundOrigin:
    case Feature.BackgroundSize: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x20300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion <= 0x30600) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.opera;
      if (version2 !== null && version2 <= 0xa0000) prefixes |= VENDOR_PREFIX_O;
      break;
    }
    case Feature.BackgroundClip: {
      const version = browsers.android;
      if (version !== null && version >= 0x40000 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x770000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null) {
        if (version2 >= 0xc0000 && version2 <= 0xe0000) prefixes |= VENDOR_PREFIX_MS;
        if (version2 >= 0x4f0000 && version2 <= 0x770000) prefixes |= VENDOR_PREFIX_WEBKIT;
      }
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x60000 && version3 <= 0xd0400) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x690000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0xd0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x180000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.FontFeatureSettings:
    case Feature.FontVariantLigatures:
    case Feature.FontLanguageOverride: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x100000 && browsersVersion <= 0x2f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x40000 && version2 <= 0x210000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x220000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.samsung;
      if (version4 !== null && version4 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.FontKerning: {
      const version = browsers.android;
      if (version !== null && version <= 0x40400) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x1d0000 && browsersVersion <= 0x200000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x80000 && version2 <= 0xb0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0x100000 && version3 <= 0x130000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x70000 && version4 <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BorderImage: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0xe0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30500 && version2 <= 0xe0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0x50000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xb0000 && version4 <= 0xc0100) prefixes |= VENDOR_PREFIX_O;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x30100 && version5 <= 0x50100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoElementSelection: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x20000 && version <= 0x3d0000) prefixes |= VENDOR_PREFIX_MOZ;
      break;
    }
    case Feature.PseudoElementPlaceholder: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x380000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0xc0000 && version2 <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.firefox;
      if (version3 !== null && version3 >= 0x120000 && version3 <= 0x320000) prefixes |= VENDOR_PREFIX_MOZ;
      const version4 = browsers.ie;
      if (version4 !== null && version4 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version5 = browsers.iosSaf;
      if (version5 !== null && version5 >= 0x40200 && version5 <= 0xa0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.opera;
      if (version6 !== null && version6 >= 0xf0000 && version6 <= 0x2b0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.safari;
      if (version7 !== null && version7 >= 0x50000 && version7 <= 0xa0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version8 = browsers.samsung;
      if (version8 !== null && version8 >= 0x40000 && version8 <= 0x60200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoClassPlaceholderShown: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x40000 && version <= 0x320000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.Hyphens: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0x60000 && browsersVersion <= 0x2a0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.ie;
      if (version2 !== null && version2 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x40200 && version3 <= 0x100600) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x50100 && version4 <= 0x100600) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoClassFullscreen: {
      const version = browsers.chrome;
      if (version !== null && version >= 0xf0000 && version <= 0x460000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0xa0000 && browsersVersion <= 0x3f0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.ie;
      if (version2 !== null && version2 >= 0xb0000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x3f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x50100 && version4 <= 0x100300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x90200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoElementBackdrop: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x200000 && browsersVersion <= 0x240000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0xc0000 && version2 <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      if (browsers.ie !== null) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0x130000 && version3 <= 0x170000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoElementFileSelectorButton: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x580000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null) {
        if (version2 >= 0xc0000 && version2 <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
        if (version2 >= 0x4f0000 && version2 <= 0x580000) prefixes |= VENDOR_PREFIX_WEBKIT;
      }
      const version3 = browsers.ie;
      if (version3 !== null && version3 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x30200 && version4 <= 0xe0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000 && version5 <= 0x4a0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x30100 && version6 <= 0xe0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.samsung;
      if (version7 !== null && version7 >= 0x40000 && version7 <= 0xe0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoClassAutofill: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x6d0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x6d0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0xe0500) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x5f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x30100 && version5 <= 0xe0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x140000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TabSize: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x40000 && version <= 0x5a0000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.opera;
      if (browsersVersion !== null && browsersVersion >= 0xa0600 && browsersVersion <= 0xc0100) prefixes |= VENDOR_PREFIX_O;
      break;
    }
    case Feature.MaxContent:
    case Feature.MinContent: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x160000 && browsersVersion <= 0x2d0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30000 && version2 <= 0x410000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x70000 && version3 <= 0xd0400) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x200000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x60100 && version5 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Fill:
    case Feature.FillAvailable: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x160000 && version <= 0x820000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.android;
      if (browsersVersion !== null && browsersVersion >= 0x40400 && browsersVersion <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.firefox;
      if (version3 !== null && version3 >= 0x30000 && version3 <= 0x410000) prefixes |= VENDOR_PREFIX_MOZ;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x70000 && version4 <= 0xd0400) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x60100 && version6 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.samsung;
      if (version7 !== null && version7 >= 0x40000 && version7 <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.FitContent: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x160000 && browsersVersion <= 0x2d0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30000 && version2 <= 0x5d0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x70000 && version3 <= 0xd0400) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x200000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x60100 && version5 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Stretch: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x160000 && version <= 0x820000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0x30000 && browsersVersion <= 0x840000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.android;
      if (version2 !== null && version2 >= 0x40400 && version2 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.edge;
      if (version3 !== null && version3 >= 0x4f0000 && version3 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x70000 && version4 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x70000 && version6 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.samsung;
      if (version7 !== null && version7 >= 0x50000 && version7 <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ZoomIn:
    case Feature.ZoomOut: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x40000 && version <= 0x240000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0x20000 && browsersVersion <= 0x170000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.opera;
      if (version2 !== null && version2 >= 0xf0000 && version2 <= 0x170000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.safari;
      if (version3 !== null && version3 >= 0x30100 && version3 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Grab:
    case Feature.Grabbing: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x40000 && version <= 0x430000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0x20000 && browsersVersion <= 0x1a0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.opera;
      if (version2 !== null && version2 >= 0xf0000 && version2 <= 0x360000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.safari;
      if (version3 !== null && version3 >= 0x30100 && version3 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Sticky: {
      const version = browsers.iosSaf;
      if (version !== null && version >= 0x60000 && version <= 0xc0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.safari;
      if (browsersVersion !== null && browsersVersion >= 0x60100 && browsersVersion <= 0xc0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TouchAction: {
      const version = browsers.ie;
      if (version !== null && version === 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.TextDecorationSkip:
    case Feature.TextDecorationSkipInk: {
      const version = browsers.iosSaf;
      if (version !== null && version >= 0x80000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.safari;
      if (browsersVersion !== null && browsersVersion >= 0x70100 && browsersVersion <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TextDecoration: {
      const version = browsers.iosSaf;
      if (version !== null && version >= 0x80000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.safari;
      if (browsersVersion !== null && browsersVersion >= 0x80000 && browsersVersion <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TextDecorationColor:
    case Feature.TextDecorationLine:
    case Feature.TextDecorationStyle: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x60000 && version <= 0x230000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.iosSaf;
      if (browsersVersion !== null && browsersVersion >= 0x80000 && browsersVersion <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.safari;
      if (version2 !== null && version2 >= 0x80000 && version2 <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TextSizeAdjust: {
      const version = browsers.firefox;
      if (version !== null && version <= 0x7f0000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.edge;
      if (browsersVersion !== null && browsersVersion >= 0xc0000 && browsersVersion <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const version2 = browsers.ie;
      if (version2 !== null && version2 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x50000 && version3 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.MaskClip:
    case Feature.MaskComposite:
    case Feature.MaskImage:
    case Feature.MaskOrigin:
    case Feature.MaskRepeat:
    case Feature.MaskBorderRepeat:
    case Feature.MaskBorderSource:
    case Feature.Mask:
    case Feature.MaskPosition:
    case Feature.MaskSize:
    case Feature.MaskBorder:
    case Feature.MaskBorderOutset:
    case Feature.MaskBorderWidth:
    case Feature.MaskBorderSlice: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x770000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x770000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x690000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x180000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ClipPath: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x180000 && browsersVersion <= 0x360000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x70000 && version2 <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x290000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x70000 && version4 <= 0x90000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x50000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BoxDecorationBreak: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x160000 && version <= 0x820000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.android;
      if (browsersVersion !== null && browsersVersion >= 0x40400 && browsersVersion <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x70000 && version3 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x60100 && version5 <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ObjectFit:
    case Feature.ObjectPosition: {
      const version = browsers.opera;
      if (version !== null && version >= 0xa0600 && version <= 0xc0100) prefixes |= VENDOR_PREFIX_O;
      break;
    }
    case Feature.ShapeMargin:
    case Feature.ShapeOutside:
    case Feature.ShapeImageThreshold: {
      const version = browsers.iosSaf;
      if (version !== null && version >= 0x80000 && version <= 0xa0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.safari;
      if (browsersVersion !== null && browsersVersion >= 0x70100 && browsersVersion <= 0xa0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TextOverflow: {
      const version = browsers.opera;
      if (version !== null && version >= 0x90000 && version <= 0xc0000) prefixes |= VENDOR_PREFIX_O;
      break;
    }
    case Feature.AtViewport: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version2 = browsers.opera;
      if (version2 !== null && version2 >= 0xb0000 && version2 <= 0xc0100) prefixes |= VENDOR_PREFIX_O;
      break;
    }
    case Feature.AtResolution: {
      const version = browsers.android;
      if (version !== null && version >= 0x20300 && version <= 0x40200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x1c0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30500 && version2 <= 0xf0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x40000 && version3 <= 0xf0600) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0x90500 && version4 <= 0xc0000) prefixes |= VENDOR_PREFIX_O;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0xf0600) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.TextAlignLast: {
      const version = browsers.firefox;
      if (version !== null && version >= 0xc0000 && version <= 0x300000) prefixes |= VENDOR_PREFIX_MOZ;
      break;
    }
    case Feature.Pixelated: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x30600 && version <= 0x400000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.iosSaf;
      if (browsersVersion !== null && browsersVersion >= 0x50000 && browsersVersion <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.opera;
      if (version2 !== null && version2 >= 0xb0600 && version2 <= 0xc0100) prefixes |= VENDOR_PREFIX_O;
      const version3 = browsers.safari;
      if (version3 !== null && version3 <= 0x60000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ImageRendering: {
      const version = browsers.ie;
      if (version !== null && version >= 0x70000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.BorderInlineStart:
    case Feature.BorderInlineEnd:
    case Feature.MarginInlineStart:
    case Feature.MarginInlineEnd:
    case Feature.PaddingInlineStart:
    case Feature.PaddingInlineEnd: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x440000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30000 && version2 <= 0x280000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x30200 && version3 <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x370000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x30100 && version5 <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x90200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.BorderBlockStart:
    case Feature.BorderBlockEnd:
    case Feature.MarginBlockStart:
    case Feature.MarginBlockEnd:
    case Feature.PaddingBlockStart:
    case Feature.PaddingBlockEnd: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x440000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x30200 && version2 <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x370000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x30100 && version4 <= 0xc0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x90200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Appearance: {
      const version = browsers.android;
      if (version !== null && version >= 0x20100 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x530000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null) {
        if (version2 >= 0xc0000 && version2 <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
        if (version2 >= 0x4f0000 && version2 <= 0x530000) prefixes |= VENDOR_PREFIX_WEBKIT;
      }
      const version3 = browsers.firefox;
      if (version3 !== null && version3 >= 0x20000 && version3 <= 0x4f0000) prefixes |= VENDOR_PREFIX_MOZ;
      if (browsers.ie !== null) prefixes |= VENDOR_PREFIX_MS;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x30200 && version4 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000 && version5 <= 0x480000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x30100 && version6 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.samsung;
      if (version7 !== null && version7 >= 0x40000 && version7 <= 0xd0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ScrollSnapType:
    case Feature.ScrollSnapCoordinate:
    case Feature.ScrollSnapDestination:
    case Feature.ScrollSnapPointsX:
    case Feature.ScrollSnapPointsY: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x90000 && version2 <= 0xa0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.safari;
      if (version3 !== null && version3 >= 0x90000 && version3 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.FlowInto:
    case Feature.FlowFrom:
    case Feature.RegionFragment: {
      const version = browsers.chrome;
      if (version !== null && version >= 0xf0000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.edge;
      if (browsersVersion !== null && browsersVersion >= 0xc0000 && browsersVersion <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const version2 = browsers.ie;
      if (version2 !== null && version2 >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x70000 && version3 <= 0xb0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x60100 && version4 <= 0xb0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.ImageSet: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x150000 && browsersVersion <= 0x700000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x700000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x60000 && version3 <= 0x90300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x620000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x60000 && version5 <= 0x90100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x160000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.WritingMode: {
      const version = browsers.android;
      if (version !== null && version >= 0x30000 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x80000 && browsersVersion <= 0x2f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.ie;
      if (version2 !== null && version2 >= 0x50500) prefixes |= VENDOR_PREFIX_MS;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x50000 && version3 <= 0xa0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x220000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x50100 && version5 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 <= 0x40000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.CrossFade: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x110000 && version <= 0x820000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.android;
      if (browsersVersion !== null && browsersVersion >= 0x40400 && browsersVersion <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x50000 && version3 <= 0x90300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x50100 && version5 <= 0x90100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x40000 && version6 <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PseudoClassReadOnly:
    case Feature.PseudoClassReadWrite: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x30000 && version <= 0x4d0000) prefixes |= VENDOR_PREFIX_MOZ;
      break;
    }
    case Feature.TextEmphasis:
    case Feature.TextEmphasisPosition:
    case Feature.TextEmphasisStyle:
    case Feature.TextEmphasisColor: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0x190000 && browsersVersion <= 0x620000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x620000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x550000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x60100 && version4 <= 0x70000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.samsung;
      if (version5 !== null && version5 >= 0x40000 && version5 <= 0x110000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.DisplayGrid:
    case Feature.InlineGrid:
    case Feature.GridTemplateColumns:
    case Feature.GridTemplateRows:
    case Feature.GridRowStart:
    case Feature.GridColumnStart:
    case Feature.GridRowEnd:
    case Feature.GridColumnEnd:
    case Feature.GridRow:
    case Feature.GridColumn:
    case Feature.GridArea:
    case Feature.GridTemplate:
    case Feature.GridTemplateAreas:
    case Feature.PlaceSelf:
    case Feature.GridColumnAlign:
    case Feature.GridRowAlign: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0xf0000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.TextSpacing: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0x120000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0x80000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.PseudoClassAnyLink: {
      const version = browsers.android;
      if (version !== null && version >= 0x40400 && version <= 0x40403) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.chrome;
      if (browsersVersion !== null && browsersVersion >= 0xf0000 && browsersVersion <= 0x400000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x30000 && version2 <= 0x310000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.iosSaf;
      if (version3 !== null && version3 >= 0x60000 && version3 <= 0x80100) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.opera;
      if (version4 !== null && version4 >= 0xf0000 && version4 <= 0x330000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.safari;
      if (version5 !== null && version5 >= 0x60100 && version5 <= 0x80000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x50000 && version6 <= 0x80200) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Isolate: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x100000 && version <= 0x2f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.firefox;
      if (browsersVersion !== null && browsersVersion >= 0xa0000 && browsersVersion <= 0x310000) prefixes |= VENDOR_PREFIX_MOZ;
      const version2 = browsers.iosSaf;
      if (version2 !== null && version2 >= 0x60000 && version2 <= 0xa0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xf0000 && version3 <= 0x220000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x60000 && version4 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.Plaintext: {
      const version = browsers.firefox;
      if (version !== null && version >= 0xa0000 && version <= 0x310000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.iosSaf;
      if (browsersVersion !== null && browsersVersion >= 0x60000 && browsersVersion <= 0xa0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.safari;
      if (version2 !== null && version2 >= 0x60000 && version2 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.IsolateOverride: {
      const version = browsers.firefox;
      if (version !== null && version >= 0x110000 && version <= 0x310000) prefixes |= VENDOR_PREFIX_MOZ;
      const browsersVersion = browsers.iosSaf;
      if (browsersVersion !== null && browsersVersion >= 0x70000 && browsersVersion <= 0xa0300) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.safari;
      if (version2 !== null && version2 >= 0x70000 && version2 <= 0xa0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.OverscrollBehavior: {
      const version = browsers.edge;
      if (version !== null && version >= 0xc0000 && version <= 0x110000) prefixes |= VENDOR_PREFIX_MS;
      const browsersVersion = browsers.ie;
      if (browsersVersion !== null && browsersVersion >= 0xa0000) prefixes |= VENDOR_PREFIX_MS;
      break;
    }
    case Feature.TextOrientation: {
      const version = browsers.safari;
      if (version !== null && version >= 0xa0100 && version <= 0xd0100) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    case Feature.PrintColorAdjust:
    case Feature.ColorAdjust: {
      const version = browsers.chrome;
      if (version !== null && version >= 0x110000 && version <= 0x820000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.android;
      if (browsersVersion !== null && browsersVersion >= 0x40400 && browsersVersion <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.edge;
      if (version2 !== null && version2 >= 0x4f0000 && version2 <= 0x7f0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version3 = browsers.firefox;
      if (version3 !== null && version3 >= 0x300000 && version3 <= 0x600000) prefixes |= VENDOR_PREFIX_MOZ;
      const version4 = browsers.iosSaf;
      if (version4 !== null && version4 >= 0x60000 && version4 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.opera;
      if (version5 !== null && version5 >= 0xf0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.safari;
      if (version6 !== null && version6 >= 0x60000 && version6 <= 0xf0200) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.samsung;
      if (version7 !== null && version7 >= 0x40000 && version7 <= 0x190000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
    default: {
      const version = browsers.chrome;
      if (version !== null && version >= 0xc0000 && version <= 0x570000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const browsersVersion = browsers.edge;
      if (browsersVersion !== null && browsersVersion >= 0x4f0000 && browsersVersion <= 0x570000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version2 = browsers.firefox;
      if (version2 !== null && version2 >= 0x40000 && version2 <= 0x4d0000) prefixes |= VENDOR_PREFIX_MOZ;
      const version3 = browsers.opera;
      if (version3 !== null && version3 >= 0xe0000 && version3 <= 0x490000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version4 = browsers.safari;
      if (version4 !== null && version4 >= 0x50000 && version4 <= 0xd0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version5 = browsers.iosSaf;
      if (version5 !== null && version5 >= 0x50000 && version5 <= 0xd0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version6 = browsers.samsung;
      if (version6 !== null && version6 >= 0x10000 && version6 <= 0xe0000) prefixes |= VENDOR_PREFIX_WEBKIT;
      const version7 = browsers.android;
      if (version7 !== null && version7 >= 0x250000 && version7 <= 0x570000) prefixes |= VENDOR_PREFIX_WEBKIT;
      break;
    }
  }
  return prefixes;
}

export function featureIsFlex2009(browsers: Browsers): boolean {
  const version = browsers.android;
  if (version !== null && version >= 0x20100 && version <= 0x40200) return true;
  const browsersVersion = browsers.chrome;
  if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x140000) return true;
  const version2 = browsers.iosSaf;
  if (version2 !== null && version2 >= 0x30200 && version2 <= 0x60000) return true;
  const version3 = browsers.safari;
  if (version3 !== null && version3 >= 0x30100 && version3 <= 0x60000) return true;
  return false;
}

export function featureIsWebkitGradient(browsers: Browsers): boolean {
  const version = browsers.android;
  if (version !== null && version >= 0x20100 && version <= 0x30000) return true;
  const browsersVersion = browsers.chrome;
  if (browsersVersion !== null && browsersVersion >= 0x40000 && browsersVersion <= 0x90000) return true;
  const version2 = browsers.iosSaf;
  if (version2 !== null && version2 >= 0x30200 && version2 <= 0x60000) return true;
  const version3 = browsers.safari;
  if (version3 !== null && version3 >= 0x40000 && version3 <= 0x60000) return true;
  return false;
}
