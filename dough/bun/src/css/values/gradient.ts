"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { numberRemEuclid } from "../../../rust/formatting.ts";
import { Vec, isSameList, mappedList, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature, featureIsCompatible } from "../compat.ts";
import { CssTokenKind, DELIMITERS_COMMA, EnumPropertyParse, EnumPropertyToCss, type Parser, vendorPrefixToCss } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_NONE, VENDOR_PREFIX_O, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { type Browsers, FEATURES_DOUBLE_POSITION_GRADIENTS, type Targets } from "../targets.ts";
import {
  type Angle,
  AngleKind,
  angleClone,
  angleEqPartialEq,
  angleIsZero,
  angleParseWithUnitlessZero,
  angleToCss as angleAngleToCss,
  angleToDegrees,
  equalsAngle,
} from "./angle.ts";
import {
  type ColorFallbackKind,
  type CssColor,
  cloneCssColor,
  cssColorDeepClone,
  cssColorEql,
  cssColorGetFallback,
  cssColorGetNecessaryFallbacks,
  cssColorIsCompatible,
  cssColorParse,
  cssColorToCss,
  equalsCssColor,
} from "./color.ts";
import {
  type Length,
  type LengthValue,
  angleToCss as lengthAngleToCss,
  cloneLength,
  equalsLength,
  lengthParse,
  lengthToCss,
  lengthToPx,
  lengthValueClone,
  lengthValueEq,
  lengthValueToCssToCss,
  lengthValueToPx,
} from "./length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";
import {
  type DimensionPercentage,
  DimensionPercentageKind,
  type NumberOrPercentage,
  NumberOrPercentageKind,
  OfDimensionPercentageAngle,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageParse,
  dimensionPercentageParse_Angle,
  dimensionPercentageToCss,
  equalsNumberOrPercentage,
  numberOrPercentageIntoF32,
  numberOrPercentageParse,
  numberOrPercentageToCss,
} from "./percentage.ts";
import {
  HorizontalPositionKeyword,
  Position,
  type PositionComponent,
  PositionComponentKind,
  VerticalPositionKeyword,
  horizontalPositionKeywordIntoLengthPercentage as positionHorizontalPositionKeywordIntoLengthPercentage,
  horizontalPositionKeywordParse as positionHorizontalPositionKeywordParse,
  horizontalPositionKeywordToCss as positionHorizontalPositionKeywordToCss,
  positionParse,
  verticalPositionKeywordIntoLengthPercentage as positionVerticalPositionKeywordIntoLengthPercentage,
  verticalPositionKeywordParse as positionVerticalPositionKeywordParse,
  verticalPositionKeywordToCss as positionVerticalPositionKeywordToCss,
} from "./position.ts";

const enum ShapeExtent {
  /** The closest side of the box to the gradient's center. */
  ClosestSide,
  /** The farthest side of the box from the gradient's center. */
  FarthestSide,
  /** The closest corner of the box to the gradient's center. */
  ClosestCorner,
  /** The farthest corner of the box from the gradient's center. */
  FarthestCorner,
}

function cloneCircle(circle: Circle): Circle {
  switch (circle.kind) {
    case CircleKind.Radius:
      return { kind: CircleKind.Radius, value: cloneLength(circle.value) };
    case CircleKind.Extent:
      return { kind: CircleKind.Extent, value: circle.value };
  }
}

function cloneEllipse(ellipse: Ellipse): Ellipse {
  switch (ellipse.kind) {
    case EllipseKind.Size:
      return { kind: EllipseKind.Size, value: ellipse.value.clone() };
    case EllipseKind.Extent:
      return { kind: EllipseKind.Extent, value: ellipse.value };
  }
}

function cloneEndingShape(endingShape: EndingShape): EndingShape {
  switch (endingShape.kind) {
    case EndingShapeKind.Ellipse:
      return { kind: EndingShapeKind.Ellipse, value: cloneEllipse(endingShape.value) };
    case EndingShapeKind.Circle:
      return { kind: EndingShapeKind.Circle, value: cloneCircle(endingShape.value) };
  }
}

function cloneGradientItem<U>(
  gradientItem: GradientItem<DimensionPercentage<U>>,
  clone: (self: U) => U,
): GradientItem<DimensionPercentage<U>> {
  switch (gradientItem.kind) {
    case GradientItemKind.ColorStop:
      return { kind: GradientItemKind.ColorStop, value: gradientItem.value.clone(clone) };
    case GradientItemKind.Hint:
      return { kind: GradientItemKind.Hint, value: dimensionPercentageClone<U>(gradientItem.value, clone) };
  }
}

function equalsCircle(circle: Circle, circle2: Circle): boolean {
  switch (circle.kind) {
    case CircleKind.Radius:
      return circle2.kind === CircleKind.Radius && equalsLength(circle.value, circle2.value);
    case CircleKind.Extent:
      return circle2.kind === CircleKind.Extent && circle.value === circle2.value;
  }
}

function equalsEllipse(ellipse: Ellipse, ellipse2: Ellipse): boolean {
  switch (ellipse.kind) {
    case EllipseKind.Size:
      return ellipse2.kind === EllipseKind.Size && ellipse.value.equals(ellipse2.value);
    case EllipseKind.Extent:
      return ellipse2.kind === EllipseKind.Extent && ellipse.value === ellipse2.value;
  }
}

function equalsEndingShape(endingShape: EndingShape, endingShape2: EndingShape): boolean {
  switch (endingShape.kind) {
    case EndingShapeKind.Ellipse:
      return endingShape2.kind === EndingShapeKind.Ellipse && equalsEllipse(endingShape.value, endingShape2.value);
    case EndingShapeKind.Circle:
      return endingShape2.kind === EndingShapeKind.Circle && equalsCircle(endingShape.value, endingShape2.value);
  }
}

export function equalsGradient(gradient: Gradient, gradient2: Gradient): boolean {
  switch (gradient.kind) {
    case GradientKind.Linear:
      return gradient2.kind === GradientKind.Linear && gradient.value.equals(gradient2.value);
    case GradientKind.RepeatingLinear:
      return gradient2.kind === GradientKind.RepeatingLinear && gradient.value.equals(gradient2.value);
    case GradientKind.Radial:
      return gradient2.kind === GradientKind.Radial && gradient.value.equals(gradient2.value);
    case GradientKind.RepeatingRadial:
      return gradient2.kind === GradientKind.RepeatingRadial && gradient.value.equals(gradient2.value);
    case GradientKind.Conic:
      return gradient2.kind === GradientKind.Conic && gradient.value.equals(gradient2.value);
    case GradientKind.RepeatingConic:
      return gradient2.kind === GradientKind.RepeatingConic && gradient.value.equals(gradient2.value);
    case GradientKind.WebkitGradient:
      return gradient2.kind === GradientKind.WebkitGradient && equalsWebKitGradient(gradient.value, gradient2.value);
  }
}

function equalsGradientItem<U>(
  gradientItem: GradientItem<DimensionPercentage<U>>,
  gradientItem2: GradientItem<DimensionPercentage<U>>,
  eq: (self: U, other: U) => boolean,
): boolean {
  switch (gradientItem.kind) {
    case GradientItemKind.ColorStop:
      return gradientItem2.kind === GradientItemKind.ColorStop && gradientItem.value.equals(gradientItem2.value, eq);
    case GradientItemKind.Hint:
      return gradientItem2.kind === GradientItemKind.Hint && dimensionPercentageEq_136(gradientItem.value, gradientItem2.value, eq);
  }
}

function equalsLineDirection(lineDirection: LineDirection, lineDirection2: LineDirection): boolean {
  switch (lineDirection.kind) {
    case LineDirectionKind.Angle:
      return lineDirection2.kind === LineDirectionKind.Angle && equalsAngle(lineDirection.value, lineDirection2.value);
    case LineDirectionKind.Horizontal:
      return lineDirection2.kind === LineDirectionKind.Horizontal && lineDirection.value === lineDirection2.value;
    case LineDirectionKind.Vertical:
      return lineDirection2.kind === LineDirectionKind.Vertical && lineDirection.value === lineDirection2.value;
    case LineDirectionKind.Corner:
      return lineDirection2.kind === LineDirectionKind.Corner && lineDirection.value.equals(lineDirection2.value);
  }
}

function equalsWebKitGradient(webKitGradient: WebKitGradient, webKitGradient2: WebKitGradient): boolean {
  switch (webKitGradient.kind) {
    case WebKitGradientKind.Linear:
      return webKitGradient2.kind === WebKitGradientKind.Linear && webKitGradient.value.equals(webKitGradient2.value);
    case WebKitGradientKind.Radial:
      return webKitGradient2.kind === WebKitGradientKind.Radial && webKitGradient.value.equals(webKitGradient2.value);
  }
}

function equalsWebKitGradientPointComponent<U>(
  webKitGradientPointComponent: WebKitGradientPointComponent<U>,
  webKitGradientPointComponent2: WebKitGradientPointComponent<U>,
): boolean {
  switch (webKitGradientPointComponent.kind) {
    case WebKitGradientPointComponentKind.Center:
      return webKitGradientPointComponent2.kind === WebKitGradientPointComponentKind.Center;
    case WebKitGradientPointComponentKind.Number:
      return (
        webKitGradientPointComponent2.kind === WebKitGradientPointComponentKind.Number &&
        equalsNumberOrPercentage(webKitGradientPointComponent.value, webKitGradientPointComponent2.value)
      );
    case WebKitGradientPointComponentKind.Side:
      return (
        webKitGradientPointComponent2.kind === WebKitGradientPointComponentKind.Side &&
        webKitGradientPointComponent.value === webKitGradientPointComponent2.value
      );
  }
}

function dimensionPercentageGradientPositionParseGradientPosition(input: Pinned<Parser>): DimensionPercentage<LengthValue> {
  return dimensionPercentageParse(input);
}

function cssValuesGradientDimensionPercentageGradientPositionParseGradientPosition(input: Pinned<Parser>): DimensionPercentage<Angle> {
  return dimensionPercentageParse_Angle(input);
}

function dimensionPercentageGradientPositionToCssGradientPosition(
  self: DimensionPercentage<LengthValue>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return dimensionPercentageToCss(self, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
}

function cssValuesGradientDimensionPercentageGradientPositionToCssGradientPosition(
  self: DimensionPercentage<Angle>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return dimensionPercentageToCss<Angle, typeof OfDimensionPercentageAngle>(self, dest, OfDimensionPercentageAngle, lengthAngleToCss);
}

function horizontalPositionKeywordParse(input: Pinned<Parser>): HorizontalPositionKeyword {
  return positionHorizontalPositionKeywordParse(input);
}

function horizontalPositionKeywordToCss(self: HorizontalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return positionHorizontalPositionKeywordToCss(self, dest);
}

function horizontalPositionKeywordIntoLengthPercentage(self: HorizontalPositionKeyword): DimensionPercentage<LengthValue> {
  return positionHorizontalPositionKeywordIntoLengthPercentage(self);
}

function verticalPositionKeywordParse(input: Pinned<Parser>): VerticalPositionKeyword {
  return positionVerticalPositionKeywordParse(input);
}

function verticalPositionKeywordToCss(self: VerticalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return positionVerticalPositionKeywordToCss(self, dest);
}

function verticalPositionKeywordIntoLengthPercentage(self: VerticalPositionKeyword): DimensionPercentage<LengthValue> {
  return positionVerticalPositionKeywordIntoLengthPercentage(self);
}

export function gradientDeepClone(self: Gradient): Gradient {
  switch (self.kind) {
    case GradientKind.Linear:
      return { kind: GradientKind.Linear, value: self.value.deepCloneDeepClone() };
    case GradientKind.RepeatingLinear:
      return { kind: GradientKind.RepeatingLinear, value: self.value.deepCloneDeepClone() };
    case GradientKind.Radial:
      return { kind: GradientKind.Radial, value: self.value.deepCloneDeepClone() };
    case GradientKind.RepeatingRadial:
      return { kind: GradientKind.RepeatingRadial, value: self.value.deepCloneDeepClone() };
    case GradientKind.Conic:
      return { kind: GradientKind.Conic, value: self.value.deepCloneDeepClone() };
    case GradientKind.RepeatingConic:
      return { kind: GradientKind.RepeatingConic, value: self.value.deepCloneDeepClone() };
    case GradientKind.WebkitGradient:
      return { kind: GradientKind.WebkitGradient, value: webKitGradientDeepClone(self.value) };
  }
}

/** A CSS [`<gradient>`](https://www.w3.org/TR/css-images-3/#gradients) value. */
export const enum GradientKind {
  /** A `linear-gradient()`, and its vendor prefix. */
  Linear,
  /** A `repeating-linear-gradient()`, and its vendor prefix. */
  RepeatingLinear,
  /** A `radial-gradient()`, and its vendor prefix. */
  Radial,
  /** A `repeating-radial-gradient`, and its vendor prefix. */
  RepeatingRadial,
  /** A `conic-gradient()`. */
  Conic,
  /** A `repeating-conic-gradient()`. */
  RepeatingConic,
  /** A legacy `-webkit-gradient()`. */
  WebkitGradient,
}
export type Gradient =
  | { readonly kind: GradientKind.Linear; readonly value: Pinned<LinearGradient> }
  | { readonly kind: GradientKind.RepeatingLinear; readonly value: Pinned<LinearGradient> }
  | { readonly kind: GradientKind.Radial; readonly value: Pinned<RadialGradient> }
  | { readonly kind: GradientKind.RepeatingRadial; readonly value: Pinned<RadialGradient> }
  | { readonly kind: GradientKind.Conic; readonly value: Pinned<ConicGradient> }
  | { readonly kind: GradientKind.RepeatingConic; readonly value: Pinned<ConicGradient> }
  | { readonly kind: GradientKind.WebkitGradient; readonly value: WebKitGradient };

export function gradientParse(input: Pinned<Parser>): Gradient {
  const location = input.currentSourceLocation();
  const func = input.expectFunction();
  return input.parseNestedBlock(input_ => {
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("linear-gradient"))) {
      return { kind: GradientKind.Linear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_NONE)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("repeating-linear-gradient"))) {
      return { kind: GradientKind.RepeatingLinear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_NONE)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("radial-gradient"))) {
      return { kind: GradientKind.Radial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_NONE)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("repeating-radial-gradient"))) {
      return { kind: GradientKind.RepeatingRadial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_NONE)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("conic-gradient"))) {
      return { kind: GradientKind.Conic, value: pinned(ConicGradient.parse(input_)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("repeating-conic-gradient"))) {
      return { kind: GradientKind.RepeatingConic, value: pinned(ConicGradient.parse(input_)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-webkit-linear-gradient"))) {
      return { kind: GradientKind.Linear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_WEBKIT)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-webkit-repeating-linear-gradient"))) {
      return { kind: GradientKind.RepeatingLinear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_WEBKIT)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-webkit-radial-gradient"))) {
      return { kind: GradientKind.Radial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_WEBKIT)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-webkit-repeating-radial-gradient"))) {
      return { kind: GradientKind.RepeatingRadial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_WEBKIT)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-moz-linear-gradient"))) {
      return { kind: GradientKind.Linear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_MOZ)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-moz-repeating-linear-gradient"))) {
      return { kind: GradientKind.RepeatingLinear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_MOZ)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-moz-radial-gradient"))) {
      return { kind: GradientKind.Radial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_MOZ)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-moz-repeating-radial-gradient"))) {
      return { kind: GradientKind.RepeatingRadial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_MOZ)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-o-linear-gradient"))) {
      return { kind: GradientKind.Linear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_O)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-o-repeating-linear-gradient"))) {
      return { kind: GradientKind.RepeatingLinear, value: pinned(LinearGradient.parse(input_, VENDOR_PREFIX_O)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-o-radial-gradient"))) {
      return { kind: GradientKind.Radial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_O)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-o-repeating-radial-gradient"))) {
      return { kind: GradientKind.RepeatingRadial, value: pinned(RadialGradient.parse(input_, VENDOR_PREFIX_O)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(func, letters("-webkit-gradient"))) {
      return { kind: GradientKind.WebkitGradient, value: webKitGradientParse(input_) };
    }
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: func }));
  });
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): ShapeExtent | null {
  if (isTextInAnyCase(key, "closest-side")) return ShapeExtent.ClosestSide;
  if (isTextInAnyCase(key, "farthest-side")) return ShapeExtent.FarthestSide;
  if (isTextInAnyCase(key, "closest-corner")) return ShapeExtent.ClosestCorner;
  if (isTextInAnyCase(key, "farthest-corner")) return ShapeExtent.FarthestCorner;
  return null;
}

export function gradientToCss(self: Gradient, dest: Pinned<Printer>): true | ThrownPrintErr {
  let f: Bytes;
  let prefix: u8 | null;
  switch (self.kind) {
    case GradientKind.Linear: {
      const g = self.value;
      f = letters("linear-gradient(");
      prefix = g.vendorPrefix;
      break;
    }
    case GradientKind.RepeatingLinear: {
      const g = self.value;
      f = letters("repeating-linear-gradient(");
      prefix = g.vendorPrefix;
      break;
    }
    case GradientKind.Radial: {
      const g = self.value;
      f = letters("radial-gradient(");
      prefix = g.vendorPrefix;
      break;
    }
    case GradientKind.RepeatingRadial: {
      const g = self.value;
      f = letters("repeating-radial-gradient(");
      prefix = g.vendorPrefix;
      break;
    }
    case GradientKind.Conic:
      f = letters("conic-gradient(");
      prefix = null;
      break;
    case GradientKind.RepeatingConic:
      f = letters("repeating-conic-gradient(");
      prefix = null;
      break;
    case GradientKind.WebkitGradient:
      f = letters("-webkit-gradient(");
      prefix = null;
      break;
  }
  if (prefix !== null) {
    const result = vendorPrefixToCss(prefix, dest);
    if (result instanceof ThrownPrintErr) return result;
  }
  const result = dest.writeStr(f);
  if (result instanceof ThrownPrintErr) return result;
  matched: {
    let linear: Pinned<LinearGradient>;
    let radial: Pinned<RadialGradient>;
    let conic: Pinned<ConicGradient>;
    arm3: {
      arm2: {
        switch (self.kind) {
          case GradientKind.Linear:
            linear = self.value;
            break;
          case GradientKind.RepeatingLinear:
            linear = self.value;
            break;
          case GradientKind.Radial:
            radial = self.value;
            break arm2;
          case GradientKind.RepeatingRadial:
            radial = self.value;
            break arm2;
          case GradientKind.Conic:
            conic = self.value;
            break arm3;
          case GradientKind.RepeatingConic:
            conic = self.value;
            break arm3;
          case GradientKind.WebkitGradient: {
            const css = webKitGradientToCss(self.value, dest);
            if (css instanceof ThrownPrintErr) return css;
            break matched;
          }
        }
        const css = linear.toCss(dest, linear.vendorPrefix !== VENDOR_PREFIX_NONE);
        if (css instanceof ThrownPrintErr) return css;
        break matched;
      }
      const css = radial.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      break matched;
    }
    const css = conic.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return dest.writeChar(ch(")"));
}

/**
 * Attempts to convert the gradient to the legacy `-webkit-gradient()` syntax.
 *
 * Returns an error in case the conversion is not possible.
 */
export function gradientGetLegacyWebkit(self: Gradient): Gradient | null {
  "use inline";
  const standard = webKitGradientFromStandard(self);
  if (standard === null) return null;
  return { kind: GradientKind.WebkitGradient, value: standard };
}

/** Returns the vendor prefix of the gradient. */
export function gradientGetVendorPrefix(self: Gradient): VendorPrefix {
  switch (self.kind) {
    case GradientKind.Linear:
      return self.value.vendorPrefix;
    case GradientKind.RepeatingLinear:
      return self.value.vendorPrefix;
    case GradientKind.Radial:
      return self.value.vendorPrefix;
    case GradientKind.RepeatingRadial:
      return self.value.vendorPrefix;
    case GradientKind.WebkitGradient:
      return VENDOR_PREFIX_WEBKIT;
    default:
      return VENDOR_PREFIX_NONE;
  }
}

/** Returns the vendor prefixes needed for the given browser targets. */
export function gradientGetNecessaryPrefixes(self: Gradient, targets: Pinned<Targets>): VendorPrefix {
  switch (self.kind) {
    case GradientKind.Linear: {
      const linear = self.value;
      return targets.prefixes(linear.vendorPrefix, CssPrefixesFeature.LinearGradient);
    }
    case GradientKind.RepeatingLinear: {
      const linear = self.value;
      return targets.prefixes(linear.vendorPrefix, CssPrefixesFeature.RepeatingLinearGradient);
    }
    case GradientKind.Radial: {
      const radial = self.value;
      return targets.prefixes(radial.vendorPrefix, CssPrefixesFeature.RadialGradient);
    }
    case GradientKind.RepeatingRadial: {
      const radial = self.value;
      return targets.prefixes(radial.vendorPrefix, CssPrefixesFeature.RepeatingRadialGradient);
    }
    default:
      return VENDOR_PREFIX_NONE;
  }
}

/** Returns a copy of the gradient with the given vendor prefix. */
export function gradientGetPrefixed(self: Gradient, prefix: VendorPrefix): Gradient {
  switch (self.kind) {
    case GradientKind.Linear: {
      const linear = self.value;
      return { kind: GradientKind.Linear, value: linear.getPrefixed(prefix) };
    }
    case GradientKind.RepeatingLinear: {
      const linear = self.value;
      return { kind: GradientKind.RepeatingLinear, value: linear.getPrefixed(prefix) };
    }
    case GradientKind.Radial: {
      const radial = self.value;
      const deepClone2 = pinned(radial.deepClone());
      deepClone2.vendorPrefix = prefix;
      return { kind: GradientKind.Radial, value: deepClone2 };
    }
    case GradientKind.RepeatingRadial: {
      const radial = self.value;
      const deepClone2 = pinned(radial.deepClone());
      deepClone2.vendorPrefix = prefix;
      return { kind: GradientKind.RepeatingRadial, value: deepClone2 };
    }
    default:
      return gradientDeepClone(self);
  }
}

/** Returns a fallback gradient for the given color fallback type. */
export function gradientGetFallback(self: Gradient, kind: ColorFallbackKind): Gradient {
  switch (self.kind) {
    case GradientKind.Linear:
      return { kind: GradientKind.Linear, value: self.value.getFallback(kind) };
    case GradientKind.RepeatingLinear:
      return { kind: GradientKind.RepeatingLinear, value: self.value.getFallback(kind) };
    case GradientKind.Radial:
      return { kind: GradientKind.Radial, value: self.value.getFallback(kind) };
    case GradientKind.RepeatingRadial:
      return { kind: GradientKind.RepeatingRadial, value: self.value.getFallback(kind) };
    case GradientKind.Conic:
      return { kind: GradientKind.Conic, value: self.value.getFallback(kind) };
    case GradientKind.RepeatingConic:
      return { kind: GradientKind.RepeatingConic, value: self.value.getFallback(kind) };
    case GradientKind.WebkitGradient:
      return { kind: GradientKind.WebkitGradient, value: webKitGradientGetFallback(self.value, kind) };
  }
}

/** Returns the color fallback types needed for the given browser targets. */
export function gradientGetNecessaryFallbacks(self: Gradient, targets: Pinned<Targets>): ColorFallbackKind {
  let fallbacks: ColorFallbackKind = 0;
  matched: {
    let linear: Pinned<LinearGradient>;
    let radial: Pinned<RadialGradient>;
    let conic: Pinned<ConicGradient>;
    arm3: {
      arm2: {
        switch (self.kind) {
          case GradientKind.Linear:
            linear = self.value;
            break;
          case GradientKind.RepeatingLinear:
            linear = self.value;
            break;
          case GradientKind.Radial:
            radial = self.value;
            break arm2;
          case GradientKind.RepeatingRadial:
            radial = self.value;
            break arm2;
          case GradientKind.Conic:
            conic = self.value;
            break arm3;
          case GradientKind.RepeatingConic:
            conic = self.value;
            break arm3;
          case GradientKind.WebkitGradient:
            break matched;
        }
        for (const item of linear.items.all()) {
          const other = gradientItemGetNecessaryFallbacks<DimensionPercentage<LengthValue>>(item, targets);
          fallbacks |= other;
        }
        break matched;
      }
      for (const item of radial.items.all()) {
        const other = gradientItemGetNecessaryFallbacks<DimensionPercentage<LengthValue>>(item, targets);
        fallbacks |= other;
      }
      break matched;
    }
    for (const item of conic.items.all()) {
      const other = gradientItemGetNecessaryFallbacks<DimensionPercentage<Angle>>(item, targets);
      fallbacks |= other;
    }
  }
  return fallbacks;
}

/** A CSS [`linear-gradient()`](https://www.w3.org/TR/css-images-3/#linear-gradients) or `repeating-linear-gradient()`. */
class LinearGradient implements Value {
  constructor(
    /** The vendor prefixes for the gradient. */
    public vendorPrefix: VendorPrefix,
    /** The direction of the gradient. */
    public direction: LineDirection,
    /** The color stops and transition hints for the gradient. */
    readonly items: Inline<Pinned<Vec<GradientItem<DimensionPercentage<LengthValue>>>>>,
  ) {}

  moved(): LinearGradient {
    return new LinearGradient(this.vendorPrefix, this.direction, this.items.moved());
  }

  equals(this: Pinned<LinearGradient>, linearGradient: Pinned<LinearGradient>): boolean {
    return (
      this.vendorPrefix === linearGradient.vendorPrefix &&
      equalsLineDirection(this.direction, linearGradient.direction) &&
      isSameList(this.items.all(), linearGradient.items.all(), (x, y) => equalsGradientItem(x, y, lengthValueEq))
    );
  }

  static parse(input: Pinned<Parser>, vendorPrefix: VendorPrefix): LinearGradient {
    const dir = caught(
      () => input.tryParse<LineDirection>(i => lineDirectionParse(i, vendorPrefix !== VENDOR_PREFIX_NONE)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    let direction: LineDirection;
    if (!(dir instanceof ThrownParseErrorParserError)) {
      input.expectComma();
      direction = dir;
    } else {
      direction = lineDirectionDefault(vendorPrefix !== VENDOR_PREFIX_NONE);
    }
    const items = pinned(parseItems(input, dimensionPercentageGradientPositionParseGradientPosition));
    return new LinearGradient(vendorPrefix, direction, items.moved());
  }

  deepCloneDeepClone(this: Pinned<LinearGradient>): LinearGradient {
    return this.deepClone();
  }

  getPrefixed(this: Pinned<LinearGradient>, prefix: VendorPrefix): LinearGradient {
    "use inline";
    const deepClone = pinned(this.deepClone());
    if (this.vendorPrefix === VENDOR_PREFIX_NONE) deepClone.direction = lineDirectionToPrefixed(this.direction);
    deepClone.vendorPrefix = prefix;
    return deepClone.moved();
  }

  toCss(this: Pinned<LinearGradient>, dest: Pinned<Printer>, isPrefixed: boolean): true | ThrownPrintErr {
    if (!lineDirectionIsDefault(this.direction, isPrefixed)) {
      const result = lineDirectionToCss(this.direction, dest, isPrefixed);
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
    }
    // todo_stuff.depth
    return serializeItems(this.items.all(), dest, dimensionPercentageGradientPositionToCssGradientPosition);
  }

  isCompatible(this: Pinned<LinearGradient>, browsers: Browsers): boolean {
    for (const item of this.items.all()) if (!gradientItemIsCompatible<DimensionPercentage<LengthValue>>(item, browsers)) return false;
    return true;
  }

  deepClone(this: Pinned<LinearGradient>): LinearGradient {
    const items = pinned(roomy<GradientItem<DimensionPercentage<LengthValue>>>(this.items.length));
    for (const in_ of this.items.all()) items.push(gradientItemDeepClone(in_, lengthValueClone));
    return new LinearGradient(this.vendorPrefix, this.direction, items.moved());
  }

  getFallback(this: Pinned<LinearGradient>, kind: ColorFallbackKind): LinearGradient {
    const all = this.items.all();
    const fallbackItems = pinned(new Vec<GradientItem<DimensionPercentage<LengthValue>>>());
    fallbackItems.reserve(all.length);
    for (const item of all) fallbackItems.push(gradientItemGetFallback(item, kind, lengthValueClone));
    return new LinearGradient(this.vendorPrefix, this.direction, fallbackItems.moved());
  }
}

/** A CSS [`radial-gradient()`](https://www.w3.org/TR/css-images-3/#radial-gradients) or `repeating-radial-gradient()`. */
class RadialGradient implements Value {
  constructor(
    /** The vendor prefixes for the gradient. */
    public vendorPrefix: VendorPrefix,
    /** The shape of the gradient. */
    readonly shape: EndingShape,
    /** The position of the gradient. */
    readonly position: Position,
    /** The color stops and transition hints for the gradient. */
    readonly items: Inline<Pinned<Vec<GradientItem<DimensionPercentage<LengthValue>>>>>,
  ) {}

  equals(this: Pinned<RadialGradient>, radialGradient: Pinned<RadialGradient>): boolean {
    return (
      this.vendorPrefix === radialGradient.vendorPrefix &&
      equalsEndingShape(this.shape, radialGradient.shape) &&
      this.position.equals(radialGradient.position) &&
      isSameList(this.items.all(), radialGradient.items.all(), (x, y) => equalsGradientItem(x, y, lengthValueEq))
    );
  }

  deepCloneDeepClone(this: Pinned<RadialGradient>): RadialGradient {
    return this.deepClone();
  }

  static parse(input: Pinned<Parser>, vendorPrefix: VendorPrefix): RadialGradient {
    // todo_stuff.depth
    let shape: EndingShape | null;
    try {
      shape = input.tryParse<EndingShape>(endingShapeParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      shape = null;
    }
    let position: Position | null;
    try {
      position = input.tryParse<Position>(input_ => {
        input_.expectIdentMatching(letters("at"));
        return positionParse(input_);
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      position = null;
    }
    if (shape !== null || position !== null) input.expectComma();
    const items = pinned(parseItems(input, dimensionPercentageGradientPositionParseGradientPosition));
    // todo_stuff.depth
    // todo_stuff.depth
    return new RadialGradient(vendorPrefix, shape ?? endingShapeDefault(), position ?? Position.center(), items.moved());
  }

  toCss(this: Pinned<RadialGradient>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (!equalsEndingShape(this.shape, endingShapeDefault())) {
      const result = endingShapeToCss(this.shape, dest);
      if (result instanceof ThrownPrintErr) return result;
      if (this.position.isCenter()) {
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
      } else {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    if (!this.position.isCenter()) {
      const result = dest.writeStr(letters("at "));
      if (result instanceof ThrownPrintErr) return result;
      const css = this.position.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
    }
    return serializeItems(this.items.all(), dest, dimensionPercentageGradientPositionToCssGradientPosition);
  }

  isCompatible(this: Pinned<RadialGradient>, browsers: Browsers): boolean {
    for (const item of this.items.all()) if (!gradientItemIsCompatible<DimensionPercentage<LengthValue>>(item, browsers)) return false;
    return true;
  }

  getFallback(this: Pinned<RadialGradient>, kind: ColorFallbackKind): RadialGradient {
    const all = this.items.all();
    const items = pinned(new Vec<GradientItem<DimensionPercentage<LengthValue>>>());
    items.reserve(all.length);
    for (const item of all) items.push(gradientItemGetFallback(item, kind, lengthValueClone));
    return new RadialGradient(this.vendorPrefix, cloneEndingShape(this.shape), this.position.deepClone(), items.moved());
  }

  deepClone(this: Pinned<RadialGradient>): RadialGradient {
    const items = pinned(roomy<GradientItem<DimensionPercentage<LengthValue>>>(this.items.length));
    for (const in_ of this.items.all()) items.push(gradientItemDeepClone(in_, lengthValueClone));
    return new RadialGradient(this.vendorPrefix, cloneEndingShape(this.shape), this.position.deepClone(), items.moved());
  }
}

/** A CSS [`conic-gradient()`](https://www.w3.org/TR/css-images-4/#conic-gradients) or `repeating-conic-gradient()`. */
class ConicGradient implements Value {
  constructor(
    /** The angle of the gradient. */
    readonly angle: Angle,
    /** The position of the gradient. */
    readonly position: Position,
    /** The color stops and transition hints for the gradient. */
    readonly items: Inline<Pinned<Vec<GradientItem<DimensionPercentage<Angle>>>>>,
  ) {}

  equals(this: Pinned<ConicGradient>, conicGradient: Pinned<ConicGradient>): boolean {
    return (
      equalsAngle(this.angle, conicGradient.angle) &&
      this.position.equals(conicGradient.position) &&
      isSameList(this.items.all(), conicGradient.items.all(), (x, y) => equalsGradientItem(x, y, angleEqPartialEq))
    );
  }

  deepCloneDeepClone(this: Pinned<ConicGradient>): ConicGradient {
    return this.deepClone();
  }

  static parse(input: Pinned<Parser>): ConicGradient {
    let angle: Angle | ThrownParseErrorParserError;
    try {
      angle = input.tryParse<Angle>(i => {
        i.expectIdentMatching(letters("from"));
        // Spec allows unitless zero angles for gradients.
        // https://w3c.github.io/csswg-drafts/css-images-4/#valdef-conic-gradient-angle
        return angleParseWithUnitlessZero(i);
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      angle = e;
    }
    let position: Position | ThrownParseErrorParserError;
    try {
      position = input.tryParse<Position>(i => {
        i.expectIdentMatching(letters("at"));
        return positionParse(i);
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      position = e;
    }
    if (!(angle instanceof ThrownParseErrorParserError) || !(position instanceof ThrownParseErrorParserError)) input.expectComma();
    const items = pinned(parseItems(input, cssValuesGradientDimensionPercentageGradientPositionParseGradientPosition));
    const angle2: Angle = { kind: AngleKind.Deg, value: Math.fround(0) };
    let angle3: Angle;
    try {
      if (angle instanceof ThrownParseErrorParserError) throw angle;
      angle3 = angle;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      angle3 = angle2;
    }
    let position2: Position;
    try {
      if (position instanceof ThrownParseErrorParserError) throw position;
      position2 = position;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      position2 = Position.center();
    }
    return new ConicGradient(angle3, position2, items.moved());
  }

  toCss(this: Pinned<ConicGradient>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (!angleIsZero(this.angle)) {
      const result = dest.writeStr(letters("from "));
      if (result instanceof ThrownPrintErr) return result;
      const css = angleAngleToCss(this.angle, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (this.position.isCenter()) {
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
      } else {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    if (!this.position.isCenter()) {
      const result = dest.writeStr(letters("at "));
      if (result instanceof ThrownPrintErr) return result;
      const css = this.position.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
    }
    return serializeItems<DimensionPercentage<Angle>>(
      this.items.all(),
      dest,
      cssValuesGradientDimensionPercentageGradientPositionToCssGradientPosition,
    );
  }

  isCompatible(this: Pinned<ConicGradient>, browsers: Browsers): boolean {
    for (const item of this.items.all()) if (!gradientItemIsCompatible<DimensionPercentage<Angle>>(item, browsers)) return false;
    return true;
  }

  getFallback(this: Pinned<ConicGradient>, kind: ColorFallbackKind): ConicGradient {
    const all = this.items.all();
    const items = pinned(new Vec<GradientItem<DimensionPercentage<Angle>>>());
    items.reserve(all.length);
    for (const item of all) items.push(gradientItemGetFallback(item, kind, angleClone));
    return new ConicGradient(this.angle, this.position.deepClone(), items.moved());
  }

  deepClone(this: Pinned<ConicGradient>): ConicGradient {
    const items = pinned(roomy<GradientItem<DimensionPercentage<Angle>>>(this.items.length));
    for (const in_ of this.items.all()) items.push(gradientItemDeepClone(in_, angleClone));
    return new ConicGradient(this.angle, this.position.deepClone(), items.moved());
  }
}

/** Payload for the `linear` variant of `WebKitGradient`. */
class WebKitGradientLinear implements Value {
  constructor(
    /** The starting point of the gradient. */
    readonly from: WebKitGradientPoint,
    /** The ending point of the gradient. */
    readonly to: WebKitGradientPoint,
    /** The color stops in the gradient. */
    readonly stops: Inline<Pinned<Vec<WebKitColorStop>>>,
  ) {}

  equals(this: Pinned<WebKitGradientLinear>, webKitGradientLinear: Pinned<WebKitGradientLinear>): boolean {
    return (
      this.from.equals(webKitGradientLinear.from) &&
      this.to.equals(webKitGradientLinear.to) &&
      isSameList(this.stops.all(), webKitGradientLinear.stops.all(), (x, y) => x.equals(y))
    );
  }

  deepCloneDeepClone(this: Pinned<WebKitGradientLinear>): WebKitGradientLinear {
    return this.deepClone();
  }

  deepClone(this: Pinned<WebKitGradientLinear>): WebKitGradientLinear {
    const stops = pinned(roomy<WebKitColorStop>(this.stops.length));
    for (const in_ of this.stops.all()) stops.push(in_.deepClone());
    return new WebKitGradientLinear(this.from, this.to, stops.moved());
  }
}

/** Payload for the `radial` variant of `WebKitGradient`. */
class WebKitGradientRadial implements Value {
  constructor(
    /** The starting point of the gradient. */
    readonly from: WebKitGradientPoint,
    /** The starting radius of the gradient. */
    readonly r0: f32,
    /** The ending point of the gradient. */
    readonly to: WebKitGradientPoint,
    /** The ending radius of the gradient. */
    readonly r1: f32,
    /** The color stops in the gradient. */
    readonly stops: Inline<Pinned<Vec<WebKitColorStop>>>,
  ) {}

  equals(this: Pinned<WebKitGradientRadial>, webKitGradientRadial: Pinned<WebKitGradientRadial>): boolean {
    return (
      this.from.equals(webKitGradientRadial.from) &&
      this.r0 === webKitGradientRadial.r0 &&
      this.to.equals(webKitGradientRadial.to) &&
      this.r1 === webKitGradientRadial.r1 &&
      isSameList(this.stops.all(), webKitGradientRadial.stops.all(), (x, y) => x.equals(y))
    );
  }

  deepCloneDeepClone(this: Pinned<WebKitGradientRadial>): WebKitGradientRadial {
    return this.deepClone();
  }

  deepClone(this: Pinned<WebKitGradientRadial>): WebKitGradientRadial {
    const stops = pinned(roomy<WebKitColorStop>(this.stops.length));
    for (const in_ of this.stops.all()) stops.push(in_.deepClone());
    return new WebKitGradientRadial(this.from, this.r0, this.to, this.r1, stops.moved());
  }
}

function webKitGradientDeepClone(self: WebKitGradient): WebKitGradient {
  "use inline";
  if (self.kind === WebKitGradientKind.Linear) return { kind: WebKitGradientKind.Linear, value: self.value.deepCloneDeepClone() };
  return { kind: WebKitGradientKind.Radial, value: self.value.deepCloneDeepClone() };
}

/** A legacy `-webkit-gradient()`. */
const enum WebKitGradientKind {
  /** A linear `-webkit-gradient()`. */
  Linear,
  /** A radial `-webkit-gradient()`. */
  Radial,
}
type WebKitGradient =
  | { readonly kind: WebKitGradientKind.Linear; readonly value: Pinned<WebKitGradientLinear> }
  | { readonly kind: WebKitGradientKind.Radial; readonly value: Pinned<WebKitGradientRadial> };

function webKitGradientParse(input: Pinned<Parser>): WebKitGradient {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  input.expectComma();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("linear"))) {
    // todo_stuff.depth
    const from = WebKitGradientPoint.parse(input);
    input.expectComma();
    const to = WebKitGradientPoint.parse(input);
    input.expectComma();
    const stops = pinned(input.parseCommaSeparated(webKitColorStopParse));
    return { kind: WebKitGradientKind.Linear, value: new WebKitGradientLinear(from, to, stops.moved()) };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("radial"))) {
    const from = WebKitGradientPoint.parse(input);
    input.expectComma();
    const r = cssNumberFnsParse(input);
    input.expectComma();
    const to = WebKitGradientPoint.parse(input);
    input.expectComma();
    const r2 = cssNumberFnsParse(input);
    input.expectComma();
    // todo_stuff.depth
    const stops = pinned(input.parseCommaSeparated(webKitColorStopParse));
    return { kind: WebKitGradientKind.Radial, value: new WebKitGradientRadial(from, r, to, r2, stops.moved()) };
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function webKitGradientToCss(self: WebKitGradient, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === WebKitGradientKind.Linear) {
    const linear = self.value;
    const result = dest.writeStr(letters("linear"));
    if (result instanceof ThrownPrintErr) return result;
    const delim = dest.delim(ch(","), false);
    if (delim instanceof ThrownPrintErr) return delim;
    const css = linear.from.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
    const destDelim = dest.delim(ch(","), false);
    if (destDelim instanceof ThrownPrintErr) return destDelim;
    const linearCss = linear.to.toCss(dest);
    if (linearCss instanceof ThrownPrintErr) return linearCss;
    for (const stop of linear.stops.all()) {
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = stop.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }
  const radial = self.value;
  const result = dest.writeStr(letters("radial"));
  if (result instanceof ThrownPrintErr) return result;
  const delim = dest.delim(ch(","), false);
  if (delim instanceof ThrownPrintErr) return delim;
  const css = radial.from.toCss(dest);
  if (css instanceof ThrownPrintErr) return css;
  const destDelim = dest.delim(ch(","), false);
  if (destDelim instanceof ThrownPrintErr) return destDelim;
  const css2 = cssNumberFnsToCss(radial.r0, dest);
  if (css2 instanceof ThrownPrintErr) return css2;
  const delim2 = dest.delim(ch(","), false);
  if (delim2 instanceof ThrownPrintErr) return delim2;
  const radialCss = radial.to.toCss(dest);
  if (radialCss instanceof ThrownPrintErr) return radialCss;
  const delim3 = dest.delim(ch(","), false);
  if (delim3 instanceof ThrownPrintErr) return delim3;
  const css3 = cssNumberFnsToCss(radial.r1, dest);
  if (css3 instanceof ThrownPrintErr) return css3;
  for (const stop of radial.stops.all()) {
    const delim = dest.delim(ch(","), false);
    if (delim instanceof ThrownPrintErr) return delim;
    const css = stop.toCss(dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return true;
}

function webKitGradientGetFallback(self: WebKitGradient, kind: ColorFallbackKind): WebKitGradient {
  if (self.kind === WebKitGradientKind.Linear) {
    const linear = self.value;
    const stops = mappedList<WebKitColorStop, WebKitColorStop>(linear.stops.all(), item => item.getFallback(kind));
    return { kind: WebKitGradientKind.Linear, value: new WebKitGradientLinear(linear.from, linear.to, stops.moved()) };
  }
  const radial = self.value;
  const stops = mappedList<WebKitColorStop, WebKitColorStop>(radial.stops.all(), item => item.getFallback(kind));
  return {
    kind: WebKitGradientKind.Radial,
    value: new WebKitGradientRadial(radial.from, radial.r0, radial.to, radial.r1, stops.moved()),
  };
}

function webKitGradientFromStandard(gradient: Gradient): WebKitGradient | null {
  if (gradient.kind === GradientKind.Linear) {
    const linear = gradient.value;
    // Convert from line direction to a from and to point, if possible.
    let from: [f32, f32];
    const direction = linear.direction;
    let to: [f32, f32];
    switch (direction.kind) {
      case LineDirectionKind.Horizontal: {
        const horizontal = direction.value;
        if (horizontal === HorizontalPositionKeyword.Left) {
          from = [Math.fround(1), Math.fround(0)];
          to = [Math.fround(0), Math.fround(0)];
        } else {
          from = [Math.fround(0), Math.fround(0)];
          to = [Math.fround(1), Math.fround(0)];
        }
        break;
      }
      case LineDirectionKind.Vertical: {
        const vertical = direction.value;
        if (vertical === VerticalPositionKeyword.Top) {
          from = [Math.fround(0), Math.fround(1)];
          to = [Math.fround(0), Math.fround(0)];
        } else {
          from = [Math.fround(0), Math.fround(0)];
          to = [Math.fround(0), Math.fround(1)];
        }
        break;
      }
      case LineDirectionKind.Corner: {
        const corner = direction.value;
        if (corner.horizontal === HorizontalPositionKeyword.Left) {
          if (corner.vertical === VerticalPositionKeyword.Top) {
            from = [Math.fround(1), Math.fround(1)];
            to = [Math.fround(0), Math.fround(0)];
          } else {
            from = [Math.fround(1), Math.fround(0)];
            to = [Math.fround(0), Math.fround(1)];
          }
        } else if (corner.vertical === VerticalPositionKeyword.Top) {
          from = [Math.fround(0), Math.fround(1)];
          to = [Math.fround(1), Math.fround(0)];
        } else {
          from = [Math.fround(0), Math.fround(0)];
          to = [Math.fround(1), Math.fround(1)];
        }
        break;
      }
      case LineDirectionKind.Angle: {
        const angle = direction.value;
        const degrees = angleToDegrees(angle);
        if (degrees === Math.fround(0)) {
          from = [Math.fround(0), Math.fround(1)];
          to = [Math.fround(0), Math.fround(0)];
        } else if (degrees === Math.fround(90)) {
          from = [Math.fround(0), Math.fround(0)];
          to = [Math.fround(1), Math.fround(0)];
        } else if (degrees === Math.fround(180)) {
          from = [Math.fround(0), Math.fround(0)];
          to = [Math.fround(0), Math.fround(1)];
        } else if (degrees === Math.fround(270)) {
          from = [Math.fround(1), Math.fround(0)];
          to = [Math.fround(0), Math.fround(0)];
        } else {
          return null;
        }
        break;
      }
    }
    const webKitGradientPoint = new WebKitGradientPoint(
      { kind: WebKitGradientPointComponentKind.Number, value: { kind: NumberOrPercentageKind.Percentage, value: from[0] } },
      { kind: WebKitGradientPointComponentKind.Number, value: { kind: NumberOrPercentageKind.Percentage, value: from[1] } },
    );
    const webKitGradientPoint2 = new WebKitGradientPoint(
      { kind: WebKitGradientPointComponentKind.Number, value: { kind: NumberOrPercentageKind.Percentage, value: to[0] } },
      { kind: WebKitGradientPointComponentKind.Number, value: { kind: NumberOrPercentageKind.Percentage, value: to[1] } },
    );
    const convertStops = convertStopsToWebkit(linear.items.all());
    if (convertStops === null) return null;
    return {
      kind: WebKitGradientKind.Linear,
      value: new WebKitGradientLinear(webKitGradientPoint, webKitGradientPoint2, convertStops.moved()),
    };
  }
  if (gradient.kind === GradientKind.Radial) {
    const radial = gradient.value;
    // Webkit radial gradients are always circles, not ellipses, and must be specified in pixels.
    const shape = radial.shape;
    let radius: f32;
    if (shape.kind === EndingShapeKind.Circle) {
      const circle = shape.value;
      if (circle.kind === CircleKind.Radius) {
        const px = lengthToPx(circle.value);
        if (px === null) return null;
        radius = px;
      } else {
        return null;
      }
    } else {
      return null;
    }
    const position = webKitGradientPointComponentFromPosition<HorizontalPositionKeyword>(radial.position.x);
    if (position === null) return null;
    const y = webKitGradientPointComponentFromPosition<VerticalPositionKeyword>(radial.position.y);
    if (y === null) return null;
    const point = new WebKitGradientPoint(position, y);
    const fround = Math.fround(0);
    const convertStops = convertStopsToWebkit(radial.items.all());
    if (convertStops === null) return null;
    return {
      kind: WebKitGradientKind.Radial,
      value: new WebKitGradientRadial(/* from */ point, fround, /* to */ point, radius, convertStops.moved()),
    };
  }
  return null;
}

/** The corner payload for `LineDirection.Corner`. */
class LineDirectionCorner implements Value {
  constructor(
    /** A horizontal position keyword, e.g. `left` or `right`. */
    readonly horizontal: HorizontalPositionKeyword,
    /** A vertical position keyword, e.g. `top` or `bottom`. */
    readonly vertical: VerticalPositionKeyword,
  ) {}

  equals(lineDirectionCorner: LineDirectionCorner): boolean {
    return this.horizontal === lineDirectionCorner.horizontal && this.vertical === lineDirectionCorner.vertical;
  }
}

/**
 * The direction of a CSS `linear-gradient()`.
 *
 * See [LinearGradient](LinearGradient).
 */
const enum LineDirectionKind {
  /** An angle. */
  Angle,
  /** A horizontal position keyword, e.g. `left` or `right`. */
  Horizontal,
  /** A vertical position keyword, e.g. `top` or `bottom`. */
  Vertical,
  /** A corner, e.g. `bottom left` or `top right`. */
  Corner,
}
type LineDirection =
  | { readonly kind: LineDirectionKind.Angle; readonly value: Angle }
  | { readonly kind: LineDirectionKind.Horizontal; readonly value: HorizontalPositionKeyword }
  | { readonly kind: LineDirectionKind.Vertical; readonly value: VerticalPositionKeyword }
  | { readonly kind: LineDirectionKind.Corner; readonly value: LineDirectionCorner };

function lineDirectionParse(input: Pinned<Parser>, isPrefixed: boolean): LineDirection {
  // Spec allows unitless zero angles for gradients.
  // https://w3c.github.io/csswg-drafts/css-images-3/#linear-gradient-syntax
  const result = caught(() => input.tryParse<Angle>(angleParseWithUnitlessZero), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const angle = result;
    return { kind: LineDirectionKind.Angle, value: angle };
  }
  if (!isPrefixed) input.expectIdentMatching(letters("to"));
  const horizontal = caught(
    () => input.tryParse<HorizontalPositionKeyword>(positionHorizontalPositionKeywordParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(horizontal instanceof ThrownParseErrorParserError)) {
    const result = caught(
      () => input.tryParse<VerticalPositionKeyword>(positionVerticalPositionKeywordParse),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result instanceof ThrownParseErrorParserError)) {
      return { kind: LineDirectionKind.Corner, value: new LineDirectionCorner(horizontal, result) };
    }
    return { kind: LineDirectionKind.Horizontal, value: horizontal };
  }
  const vertical = positionVerticalPositionKeywordParse(input);
  const result3 = caught(
    () => input.tryParse<HorizontalPositionKeyword>(positionHorizontalPositionKeywordParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result3 instanceof ThrownParseErrorParserError)) {
    return { kind: LineDirectionKind.Corner, value: new LineDirectionCorner(result3, vertical) };
  }
  return { kind: LineDirectionKind.Vertical, value: vertical };
}

/** `to bottom`. The prefixed syntax names the side a gradient starts from: there it is `top`. */
function lineDirectionDefault(isPrefixed: boolean): LineDirection {
  "use inline";
  return { kind: LineDirectionKind.Vertical, value: isPrefixed ? VerticalPositionKeyword.Top : VerticalPositionKeyword.Bottom };
}

/** Whether the direction can be left out. A prefixed angle stays as written. */
function lineDirectionIsDefault(self: LineDirection, isPrefixed: boolean): boolean {
  "use inline";
  if (self.kind === LineDirectionKind.Angle) {
    const angle = self.value;
    return !isPrefixed && angleToDegrees(angle) === Math.fround(180);
  }
  return equalsLineDirection(self, lineDirectionDefault(isPrefixed));
}

/**
 * A standard direction in the prefixed syntax: the opposite side, or the angle measured
 * counterclockwise from `to right`.
 */
function lineDirectionToPrefixed(self: LineDirection): LineDirection {
  if (lineDirectionIsDefault(self, false)) return lineDirectionDefault(true);
  switch (self.kind) {
    case LineDirectionKind.Angle: {
      const angle = self.value;
      return {
        kind: LineDirectionKind.Angle,
        value: {
          kind: AngleKind.Deg,
          value: Math.fround(numberRemEuclid(+Math.fround(+Math.fround(90) - +angleToDegrees(angle)), +Math.fround(360))),
        },
      };
    }
    case LineDirectionKind.Horizontal:
      return {
        kind: LineDirectionKind.Horizontal,
        value: self.value === HorizontalPositionKeyword.Left ? HorizontalPositionKeyword.Right : HorizontalPositionKeyword.Left,
      };
    case LineDirectionKind.Vertical:
      return {
        kind: LineDirectionKind.Vertical,
        value: self.value === VerticalPositionKeyword.Top ? VerticalPositionKeyword.Bottom : VerticalPositionKeyword.Top,
      };
    case LineDirectionKind.Corner: {
      const corner = self.value;
      const horizontal = corner.horizontal;
      const vertical = corner.vertical;
      return {
        kind: LineDirectionKind.Corner,
        value: new LineDirectionCorner(
          horizontal === HorizontalPositionKeyword.Left ? HorizontalPositionKeyword.Right : HorizontalPositionKeyword.Left,
          vertical === VerticalPositionKeyword.Top ? VerticalPositionKeyword.Bottom : VerticalPositionKeyword.Top,
        ),
      };
    }
  }
}

function lineDirectionToCss(self: LineDirection, dest: Pinned<Printer>, isPrefixed: boolean): true | ThrownPrintErr {
  switch (self.kind) {
    case LineDirectionKind.Angle: {
      const angle = self.value;
      return angleAngleToCss(angle, dest);
    }
    case LineDirectionKind.Horizontal: {
      const k = self.value;
      if (dest.minify && !isPrefixed) return dest.writeStr(k === HorizontalPositionKeyword.Left ? letters("270deg") : letters("90deg"));
      if (!isPrefixed) {
        const result = dest.writeStr(letters("to "));
        if (result instanceof ThrownPrintErr) return result;
      }
      return positionHorizontalPositionKeywordToCss(k, dest);
    }
    case LineDirectionKind.Vertical: {
      const k = self.value;
      if (dest.minify && !isPrefixed) return dest.writeStr(k === VerticalPositionKeyword.Top ? letters("0deg") : letters("180deg"));
      if (!isPrefixed) {
        const result = dest.writeStr(letters("to "));
        if (result instanceof ThrownPrintErr) return result;
      }
      return positionVerticalPositionKeywordToCss(k, dest);
    }
    case LineDirectionKind.Corner: {
      const c = self.value;
      if (!isPrefixed) {
        const result = dest.writeStr(letters("to "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = positionVerticalPositionKeywordToCss(c.vertical, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      return positionHorizontalPositionKeywordToCss(c.horizontal, dest);
    }
  }
}

/**
 * Either a color stop or interpolation hint within a gradient.
 *
 * This type is generic, and items may be either a [LengthPercentage](super::length::LengthPercentage)
 * or [Angle](super::angle::Angle) depending on what type of gradient it is within.
 */
const enum GradientItemKind {
  /** A color stop. */
  ColorStop,
  /** A color interpolation hint. */
  Hint,
}
type GradientItem<D> =
  { readonly kind: GradientItemKind.ColorStop; readonly value: ColorStop<D> } | { readonly kind: GradientItemKind.Hint; readonly value: D };

function gradientItemToCss<D>(
  self: GradientItem<D>,
  dest: Pinned<Printer>,
  toCss: (dimensionPercentage: D, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  if (self.kind === GradientItemKind.ColorStop) return self.value.toCss(dest, toCss);
  return toCss(self.value, dest);
}

function gradientItemDeepClone<U>(
  gradientItem: GradientItem<DimensionPercentage<U>>,
  clone: (self: U) => U,
): GradientItem<DimensionPercentage<U>> {
  return cloneGradientItem<U>(gradientItem, clone);
}

function gradientItemIsCompatible<D>(self: GradientItem<D>, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === GradientItemKind.ColorStop) return cssColorIsCompatible(self.value.color, browsers);
  return featureIsCompatible(CssCompatFeature.GradientInterpolationHints, browsers);
}

/** Returns a fallback gradient item for the given color fallback type. */
function gradientItemGetFallback<U>(
  gradientItem: GradientItem<DimensionPercentage<U>>,
  kind: ColorFallbackKind,
  clone: (self: U) => U,
): GradientItem<DimensionPercentage<U>> {
  if (gradientItem.kind === GradientItemKind.ColorStop) {
    const stop = gradientItem.value;
    const fallback = cssColorGetFallback(stop.color, kind);
    const position = stop.position;
    return {
      kind: GradientItemKind.ColorStop,
      value: new ColorStop<DimensionPercentage<U>>(fallback, position !== null ? dimensionPercentageClone(position, clone) : null),
    };
  }
  return cloneGradientItem<U>(gradientItem, clone);
}

/** Returns the color fallback types needed for the given browser targets. */
function gradientItemGetNecessaryFallbacks<D>(self: GradientItem<D>, targets: Pinned<Targets>): ColorFallbackKind {
  if (self.kind === GradientItemKind.ColorStop) {
    const stop = self.value;
    return cssColorGetNecessaryFallbacks(stop.color, targets);
  }
  return 0;
}

function endingShapeParse(input: Pinned<Parser>): EndingShape {
  return endingShapeParseParse(input);
}

function endingShapeParseParse(input: Pinned<Parser>): EndingShape {
  const result = caught(() => input.tryParse<Ellipse>(ellipseParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: EndingShapeKind.Ellipse, value: result };
  return { kind: EndingShapeKind.Circle, value: circleParse(input) };
}

function endingShapeToCss(self: EndingShape, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return endingShapeToCssToCss(self, dest);
}

function endingShapeToCssToCss(self: EndingShape, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === EndingShapeKind.Ellipse) {
    const inner = self.value;
    return ellipseToCss(inner, dest);
  }
  const inner = self.value;
  return circleToCss(inner, dest);
}

/**
 * A `radial-gradient()` [ending shape](https://www.w3.org/TR/css-images-3/#valdef-radial-gradient-ending-shape).
 *
 * See [RadialGradient](RadialGradient).
 */
const enum EndingShapeKind {
  /** An ellipse. */
  Ellipse,
  /** A circle. */
  Circle,
}
type EndingShape =
  { readonly kind: EndingShapeKind.Ellipse; readonly value: Ellipse } | { readonly kind: EndingShapeKind.Circle; readonly value: Circle };

function endingShapeDefault(): EndingShape {
  "use inline";
  return { kind: EndingShapeKind.Ellipse, value: { kind: EllipseKind.Extent, value: ShapeExtent.FarthestCorner } };
}

/** An x/y position within a legacy `-webkit-gradient()`. */
class WebKitGradientPoint implements Value {
  constructor(
    /** The x-position. */
    readonly x: WebKitGradientPointComponent<HorizontalPositionKeyword>,
    /** The y-position. */
    readonly y: WebKitGradientPointComponent<VerticalPositionKeyword>,
  ) {}

  equals(webKitGradientPoint: WebKitGradientPoint): boolean {
    return (
      equalsWebKitGradientPointComponent<HorizontalPositionKeyword>(this.x, webKitGradientPoint.x) &&
      equalsWebKitGradientPointComponent<VerticalPositionKeyword>(this.y, webKitGradientPoint.y)
    );
  }

  static parse(input: Pinned<Parser>): WebKitGradientPoint {
    "use inline";
    const webKitGradientPointComponent = webKitGradientPointComponentParse(input, horizontalPositionKeywordParse);
    return new WebKitGradientPoint(webKitGradientPointComponent, webKitGradientPointComponentParse(input, verticalPositionKeywordParse));
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = webKitGradientPointComponentToCss(
      this.x,
      dest,
      horizontalPositionKeywordIntoLengthPercentage,
      horizontalPositionKeywordToCss,
    );
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    return webKitGradientPointComponentToCss(this.y, dest, verticalPositionKeywordIntoLengthPercentage, verticalPositionKeywordToCss);
  }
}

/** A keyword or number within a [WebKitGradientPoint](WebKitGradientPoint). */
const enum WebKitGradientPointComponentKind {
  /** The `center` keyword. */
  Center,
  /** A number or percentage. */
  Number,
  /** A side keyword. */
  Side,
}
type WebKitGradientPointComponent<S> =
  | { readonly kind: WebKitGradientPointComponentKind.Center }
  | { readonly kind: WebKitGradientPointComponentKind.Number; readonly value: NumberOrPercentage }
  | { readonly kind: WebKitGradientPointComponentKind.Side; readonly value: S };

function webKitGradientPointComponentParse<S>(input: Pinned<Parser>, parse: (input: Pinned<Parser>) => S): WebKitGradientPointComponent<S> {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("center"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: WebKitGradientPointComponentKind.Center };
  const number = caught(
    () => input.tryParse<NumberOrPercentage>(numberOrPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(number instanceof ThrownParseErrorParserError)) return { kind: WebKitGradientPointComponentKind.Number, value: number };
  const keyword = parse(input);
  return { kind: WebKitGradientPointComponentKind.Side, value: keyword };
}

function webKitGradientPointComponentToCss<S>(
  self: WebKitGradientPointComponent<S>,
  dest: Pinned<Printer>,
  intoLengthPercentage: (horizontalPositionKeyword: S) => DimensionPercentage<LengthValue>,
  toCss: (horizontalPositionKeyword: S, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  switch (self.kind) {
    case WebKitGradientPointComponentKind.Center:
      if (dest.minify) return dest.writeStr(letters("50%"));
      return dest.writeStr(letters("center"));
    case WebKitGradientPointComponentKind.Number: {
      const lp = self.value;
      if (lp.kind === NumberOrPercentageKind.Percentage && lp.value === Math.fround(0)) return dest.writeChar(ch("0"));
      return numberOrPercentageToCss(lp, dest);
    }
    case WebKitGradientPointComponentKind.Side: {
      const s = self.value;
      if (dest.minify) {
        const lp = intoLengthPercentage(s);
        return dimensionPercentageToCss(lp, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      }
      return toCss(s, dest);
    }
  }
}

/** Attempts to convert a standard position to a webkit gradient point. */
function webKitGradientPointComponentFromPosition<S>(this_: PositionComponent<S>): WebKitGradientPointComponent<S> | null {
  switch (this_.kind) {
    case PositionComponentKind.Center:
      return { kind: WebKitGradientPointComponentKind.Center };
    case PositionComponentKind.Length: {
      const len = this_.value;
      let numberOrPercentage: NumberOrPercentage;
      if (len.kind === DimensionPercentageKind.Percentage) {
        numberOrPercentage = { kind: NumberOrPercentageKind.Percentage, value: len.value };
      } else if (len.kind === DimensionPercentageKind.Dimension) {
        // Webkit gradient points can only be specified in pixels.
        const px = lengthValueToPx(len.value);
        if (px === null) return null;
        numberOrPercentage = { kind: NumberOrPercentageKind.Number, value: px };
      } else {
        return null;
      }
      return { kind: WebKitGradientPointComponentKind.Number, value: numberOrPercentage };
    }
    case PositionComponentKind.Side: {
      const s = this_.value;
      if (s.offset !== null) return null;
      return { kind: WebKitGradientPointComponentKind.Side, value: s.side };
    }
  }
}

/** A color stop within a legacy `-webkit-gradient()`. */
class WebKitColorStop implements Value {
  constructor(
    /** The color of the color stop. */
    readonly color: CssColor,
    /** The position of the color stop. */
    readonly position: f32,
  ) {}

  clone(): WebKitColorStop {
    return new WebKitColorStop(cloneCssColor(this.color), this.position);
  }

  equals(webKitColorStop: WebKitColorStop): boolean {
    return equalsCssColor(this.color, webKitColorStop.color) && this.position === webKitColorStop.position;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.position === Math.fround(0)) {
      const result = dest.writeStr(letters("from("));
      if (result instanceof ThrownPrintErr) return result;
      const css = cssColorToCss(this.color, dest);
      if (css instanceof ThrownPrintErr) return css;
    } else if (this.position === Math.fround(1)) {
      const result = dest.writeStr(letters("to("));
      if (result instanceof ThrownPrintErr) return result;
      const css = cssColorToCss(this.color, dest);
      if (css instanceof ThrownPrintErr) return css;
    } else {
      const result = dest.writeStr(letters("color-stop("));
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(this.position, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css2 = cssColorToCss(this.color, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
    }
    return dest.writeChar(ch(")"));
  }

  getFallback(kind: ColorFallbackKind): WebKitColorStop {
    return new WebKitColorStop(cssColorGetFallback(this.color, kind), this.position);
  }

  deepClone(): WebKitColorStop {
    return this.clone();
  }
}

function webKitColorStopParse(input: Pinned<Parser>): WebKitColorStop {
  const location = input.currentSourceLocation();
  const function_ = input.expectFunction();
  return input.parseNestedBlock(i => {
    let position: f32;
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("color-stop"))) {
      const p = numberOrPercentageParse(i);
      i.expectComma();
      position = numberOrPercentageIntoF32(p);
    } else if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("from"))) {
      position = Math.fround(0);
    } else if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("to"))) {
      position = Math.fround(1);
    } else {
      throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: function_ }));
    }
    const color = cssColorParse(i);
    return new WebKitColorStop(color, position);
  });
}

/**
 * A [`<color-stop>`](https://www.w3.org/TR/css-images-4/#color-stop-syntax) within a gradient.
 *
 * This type is generic, and may be either a [LengthPercentage](super::length::LengthPercentage)
 * or [Angle](super::angle::Angle) depending on what type of gradient it is within.
 */
class ColorStop<D> implements Value {
  constructor(
    /** The color of the color stop. */
    readonly color: CssColor,
    /** The position of the color stop. */
    readonly position: D | null,
  ) {}

  clone<U>(this: ColorStop<DimensionPercentage<U>>, clone: (self: U) => U): ColorStop<DimensionPercentage<U>> {
    const position = this.position;
    return new ColorStop<DimensionPercentage<U>>(
      cloneCssColor(this.color),
      position !== null ? dimensionPercentageClone(position, clone) : null,
    );
  }

  equals<U>(
    this: ColorStop<DimensionPercentage<U>>,
    colorStop: ColorStop<DimensionPercentage<U>>,
    eq: (self: U, other: U) => boolean,
  ): boolean {
    return (
      equalsCssColor(this.color, colorStop.color) &&
      (this.position === null || colorStop.position === null
        ? this.position === null && colorStop.position === null
        : dimensionPercentageEq_136<U>(this.position, colorStop.position, eq))
    );
  }

  static parse<D>(input: Pinned<Parser>, parse: (input: Pinned<Parser>) => D): ColorStop<D> {
    "use inline";
    const color = cssColorParse(input);
    let position: D | null;
    try {
      position = input.tryParse<D>(parse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      position = null;
    }
    return new ColorStop<D>(color, position);
  }

  toCss(dest: Pinned<Printer>, toCss: (dimensionPercentage: D, dest: Pinned<Printer>) => true | ThrownPrintErr): true | ThrownPrintErr {
    const result = cssColorToCss(this.color, dest);
    if (result instanceof ThrownPrintErr) return result;
    const position = this.position;
    if (position !== null) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = toCss(position, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }
}

/** Payload for `Ellipse.Size`. */
class EllipseSize implements Value {
  constructor(
    /** The x-radius of the ellipse. */
    readonly x: DimensionPercentage<LengthValue>,
    /** The y-radius of the ellipse. */
    readonly y: DimensionPercentage<LengthValue>,
  ) {}

  clone(): EllipseSize {
    return new EllipseSize(dimensionPercentageClone(this.x, lengthValueClone), dimensionPercentageClone(this.y, lengthValueClone));
  }

  equals(ellipseSize: EllipseSize): boolean {
    return (
      dimensionPercentageEq_136(this.x, ellipseSize.x, lengthValueEq) && dimensionPercentageEq_136(this.y, ellipseSize.y, lengthValueEq)
    );
  }
}

/**
 * An ellipse ending shape for a `radial-gradient()`.
 *
 * See [RadialGradient](RadialGradient).
 */
const enum EllipseKind {
  /** An ellipse with a specified horizontal and vertical radius. */
  Size,
  /** A shape extent keyword. */
  Extent,
}
type Ellipse =
  { readonly kind: EllipseKind.Size; readonly value: EllipseSize } | { readonly kind: EllipseKind.Extent; readonly value: ShapeExtent };

function ellipseParse(input: Pinned<Parser>): Ellipse {
  const result = caught(() => input.tryParse<ShapeExtent>(shapeExtentParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    // The `ellipse` keyword is optional, but only if the `circle` keyword is not present.
    // If it is, then we'll re-parse as a circle.
    let result2: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("circle"));
      });
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result2 = e;
    }
    if (!(result2 instanceof ThrownParseErrorParserError)) throw thrownParseErrorParserError(input.newErrorForNextToken());
    let result3: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("ellipse"));
      });
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result3 = e;
    }
    return { kind: EllipseKind.Extent, value: result };
  }
  const result2 = caught(
    () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result2 instanceof ThrownParseErrorParserError)) {
    const dimensionPercentage = result2;
    const inputParse = dimensionPercentageParse(input);
    // The `ellipse` keyword is optional if there are two lengths.
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("ellipse"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    return { kind: EllipseKind.Size, value: new EllipseSize(dimensionPercentage, inputParse) };
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("ellipse"));
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError)) {
    const extent = caught(() => input.tryParse<ShapeExtent>(shapeExtentParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(extent instanceof ThrownParseErrorParserError)) return { kind: EllipseKind.Extent, value: extent };
    const result2 = caught(
      () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result2 instanceof ThrownParseErrorParserError)) {
      return {
        kind: EllipseKind.Size,
        value: new EllipseSize(result2, dimensionPercentageParse(input)),
      };
    }
    // Assume `farthest-corner` if only the `ellipse` keyword is present.
    return { kind: EllipseKind.Extent, value: ShapeExtent.FarthestCorner };
  }
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

function ellipseToCss(self: Ellipse, dest: Pinned<Printer>): true | ThrownPrintErr {
  // The `ellipse` keyword is optional, so we don't emit it.
  if (self.kind === EllipseKind.Size) {
    const s = self.value;
    const result = dimensionPercentageToCss(s.x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    return dimensionPercentageToCss(s.y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  }
  return shapeExtentToCss(self.value, dest);
}

function shapeExtentFromAsciiCaseInsensitive(ident: Bytes): ShapeExtent | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

function shapeExtentParse(input: Pinned<Parser>): ShapeExtent {
  return EnumPropertyParse<ShapeExtent>(input, shapeExtentFromAsciiCaseInsensitive);
}

function shapeExtentToCss(self: ShapeExtent, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<ShapeExtent>(self, dest, FromFrom);
}

function FromFrom(v: ShapeExtent): string {
  "use inline";
  switch (v) {
    case ShapeExtent.ClosestSide:
      return "closest-side";
    case ShapeExtent.FarthestSide:
      return "farthest-side";
    case ShapeExtent.ClosestCorner:
      return "closest-corner";
    default:
      return "farthest-corner";
  }
}

/**
 * A circle ending shape for a `radial-gradient()`.
 *
 * See [RadialGradient](RadialGradient).
 */
const enum CircleKind {
  /** A circle with a specified radius. */
  Radius,
  /** A shape extent keyword. */
  Extent,
}
type Circle =
  { readonly kind: CircleKind.Radius; readonly value: Length } | { readonly kind: CircleKind.Extent; readonly value: ShapeExtent };

function circleParse(input: Pinned<Parser>): Circle {
  const result = caught(() => input.tryParse<ShapeExtent>(shapeExtentParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    // The `circle` keyword is required. If it's not there, then it's an ellipse.
    input.expectIdentMatching(letters("circle"));
    return { kind: CircleKind.Extent, value: result };
  }
  const result2 = caught(() => input.tryParse<Length>(lengthParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result2 instanceof ThrownParseErrorParserError)) {
    // The `circle` keyword is optional if there is only a single length.
    // We are assuming here that Ellipse.parse ran first.
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("circle"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    return { kind: CircleKind.Radius, value: result2 };
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("circle"));
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError)) {
    const extent = caught(() => input.tryParse<ShapeExtent>(shapeExtentParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(extent instanceof ThrownParseErrorParserError)) return { kind: CircleKind.Extent, value: extent };
    const length = caught(() => input.tryParse<Length>(lengthParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(length instanceof ThrownParseErrorParserError)) return { kind: CircleKind.Radius, value: length };
    // If only the `circle` keyword was given, default to `farthest-corner`.
    return { kind: CircleKind.Extent, value: ShapeExtent.FarthestCorner };
  }
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

function circleToCss(self: Circle, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === CircleKind.Radius) return lengthToCss(self.value, dest);
  const extent = self.value;
  const result = dest.writeStr(letters("circle"));
  if (result instanceof ThrownPrintErr) return result;
  if (extent !== ShapeExtent.FarthestCorner) {
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = shapeExtentToCss(extent, dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return true;
}

function parseItems<D>(input: Pinned<Parser>, parse: (input: Pinned<Parser>) => D): Vec<GradientItem<D>> {
  const items = pinned(new Vec<GradientItem<D>>());
  let seenStop: boolean = false;
  for (;;) {
    input.parseUntilBeforeAParserVoid(DELIMITERS_COMMA, i => {
      if (seenStop) {
        const hint = caught(() => i.tryParse<D>(parse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(hint instanceof ThrownParseErrorParserError)) {
          seenStop = false;
          items.push({ kind: GradientItemKind.Hint, value: hint });
          return;
        }
      }
      const stop = ColorStop.parse<D>(i, parse);
      const position = caught(() => i.tryParse<D>(parse), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(position instanceof ThrownParseErrorParserError)) {
        const color = cloneCssColor(stop.color);
        items.push({ kind: GradientItemKind.ColorStop, value: stop });
        items.push({ kind: GradientItemKind.ColorStop, value: new ColorStop<D>(color, position) });
      } else {
        items.push({ kind: GradientItemKind.ColorStop, value: stop });
      }
      seenStop = true;
    });
    const token = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(token instanceof ThrownParseErrorParserError) && token.kind === CssTokenKind.Comma) continue;
    if (!(token instanceof ThrownParseErrorParserError)) unreachable();
    break;
  }
  return items.moved();
}

function serializeItems<D>(
  items: Lasting<GradientItem<D>[]>,
  dest: Pinned<Printer>,
  toCss: (dimensionPercentage: D, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  let first: boolean = true;
  let last: GradientItem<D> | null = null;
  for (const item of items) {
    // Use double position stop if the last stop is the same color and all targets support it.
    if (
      last !== null &&
      !dest.targets.shouldCompile(CssCompatFeature.DoublePositionGradients, FEATURES_DOUBLE_POSITION_GRADIENTS) &&
      last.kind === GradientItemKind.ColorStop &&
      item.kind === GradientItemKind.ColorStop
    ) {
      const prevCs = last.value;
      const itemCs = item.value;
      const pos = itemCs.position;
      if (pos !== null && prevCs.position !== null && cssColorEql(prevCs.color, itemCs.color)) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
        const css = toCss(pos, dest);
        if (css instanceof ThrownPrintErr) return css;
        last = null;
        continue;
      }
    }
    if (first) {
      first = false;
    } else {
      const result = dest.delim(ch(","), false);
      if (result instanceof ThrownPrintErr) return result;
    }
    const result = gradientItemToCss<D>(item, dest, toCss);
    if (result instanceof ThrownPrintErr) return result;
    last = item as GradientItem<D> | null;
  }
  return true;
}

function convertStopsToWebkit(items: Lasting<GradientItem<DimensionPercentage<LengthValue>>[]>): Pinned<Vec<WebKitColorStop>> | null {
  const stops = pinned(roomy<WebKitColorStop>(items.length));
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === GradientItemKind.ColorStop) {
      const stop = item.value;
      // webkit stops must always be percentage based, not length based.
      const pos = stop.position;
      let position: f32;
      if (pos !== null) {
        const dimensionPercentage = pos;
        if (dimensionPercentage.kind === DimensionPercentageKind.Percentage) position = dimensionPercentage.value;
        else return null;
      } else if (i === 0) {
        position = Math.fround(0);
      } else if (i === items.length - 1) {
        position = Math.fround(1);
      } else {
        return null;
      }
      stops.push(new WebKitColorStop(cssColorDeepClone(stop.color), position));
    } else {
      return null;
    }
  }
  return stops;
}
