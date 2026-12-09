"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions, toCss2 } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { VendorPrefix } from "../index.ts";
import { Feature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyIdTag } from "./property-table.ts";
import {
  type Angle,
  AngleKind,
  angleIsZero,
  angleParse,
  angleParseWithUnitlessZero,
  angleToCss,
  angleToCssWithUnitlessZero,
  equalsAngle,
} from "../values/angle.ts";
import {
  type LengthValue,
  lengthValueClone,
  lengthValueEq,
  lengthValueIsZero,
  lengthValueParse,
  lengthValueToCss,
  lengthValueToCssToCss,
  lengthValueZero,
  lengthValueZeroIsZero,
} from "../values/length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import {
  type DimensionPercentage,
  type NumberOrPercentage,
  NumberOrPercentageKind,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsZero,
  dimensionPercentageParse,
  dimensionPercentageToCss,
  dimensionPercentageZero,
  equalsNumberOrPercentage,
  numberOrPercentageIntoF32,
  numberOrPercentageParse,
  numberOrPercentageToCss,
} from "../values/percentage.ts";

/** A value for the [transform-style](https://drafts.csswg.org/css-transforms-2/#transform-style-property) property. */
export const enum TransformStyle {
  Flat,
  Preserve3d,
}

/** A value for the [transform-box](https://drafts.csswg.org/css-transforms-1/#transform-box) property. */
export const enum TransformBox {
  /** Uses the content box as reference box. */
  ContentBox,
  /** Uses the border box as reference box. */
  BorderBox,
  /** Uses the object bounding box as reference box. */
  FillBox,
  /** Uses the stroke bounding box as reference box. */
  StrokeBox,
  /** Uses the nearest SVG viewport as reference box. */
  ViewBox,
}

/** A value for the [backface-visibility](https://drafts.csswg.org/css-transforms-2/#backface-visibility-property) property. */
export const enum BackfaceVisibility {
  Visible,
  Hidden,
}

function cloneTransform(transform: Transform): Transform {
  switch (transform.kind) {
    case TransformTag.Translate:
      return {
        kind: TransformTag.Translate,
        x: dimensionPercentageClone<LengthValue>(transform.x, lengthValueClone),
        y: dimensionPercentageClone<LengthValue>(transform.y, lengthValueClone),
      };
    case TransformTag.TranslateX:
      return { kind: TransformTag.TranslateX, value: dimensionPercentageClone<LengthValue>(transform.value, lengthValueClone) };
    case TransformTag.TranslateY:
      return { kind: TransformTag.TranslateY, value: dimensionPercentageClone<LengthValue>(transform.value, lengthValueClone) };
    case TransformTag.TranslateZ:
      return { kind: TransformTag.TranslateZ, value: transform.value };
    case TransformTag.Translate3d:
      return {
        kind: TransformTag.Translate3d,
        x: dimensionPercentageClone<LengthValue>(transform.x, lengthValueClone),
        y: dimensionPercentageClone<LengthValue>(transform.y, lengthValueClone),
        z: transform.z,
      };
    case TransformTag.Scale:
      return { kind: TransformTag.Scale, x: transform.x, y: transform.y };
    case TransformTag.ScaleX:
      return { kind: TransformTag.ScaleX, value: transform.value };
    case TransformTag.ScaleY:
      return { kind: TransformTag.ScaleY, value: transform.value };
    case TransformTag.ScaleZ:
      return { kind: TransformTag.ScaleZ, value: transform.value };
    case TransformTag.Scale3d:
      return { kind: TransformTag.Scale3d, x: transform.x, y: transform.y, z: transform.z };
    case TransformTag.Rotate:
      return { kind: TransformTag.Rotate, value: transform.value };
    case TransformTag.RotateX:
      return { kind: TransformTag.RotateX, value: transform.value };
    case TransformTag.RotateY:
      return { kind: TransformTag.RotateY, value: transform.value };
    case TransformTag.RotateZ:
      return { kind: TransformTag.RotateZ, value: transform.value };
    case TransformTag.Rotate3d:
      return { kind: TransformTag.Rotate3d, x: transform.x, y: transform.y, z: transform.z, angle: transform.angle };
    case TransformTag.Skew:
      return { kind: TransformTag.Skew, x: transform.x, y: transform.y };
    case TransformTag.SkewX:
      return { kind: TransformTag.SkewX, value: transform.value };
    case TransformTag.SkewY:
      return { kind: TransformTag.SkewY, value: transform.value };
    case TransformTag.Perspective:
      return { kind: TransformTag.Perspective, value: transform.value };
    case TransformTag.Matrix:
      return { kind: TransformTag.Matrix, value: transform.value };
    case TransformTag.Matrix3d:
      return { kind: TransformTag.Matrix3d, value: transform.value };
  }
}

function cloneTranslate(translate: Translate): Translate {
  switch (translate.kind) {
    case TranslateKind.None:
      return { kind: TranslateKind.None };
    case TranslateKind.Xyz:
      return {
        kind: TranslateKind.Xyz,
        x: dimensionPercentageClone<LengthValue>(translate.x, lengthValueClone),
        y: dimensionPercentageClone<LengthValue>(translate.y, lengthValueClone),
        z: translate.z,
      };
  }
}

function equalsPerspective(perspective: Perspective, perspective2: Perspective): boolean {
  switch (perspective.kind) {
    case PerspectiveKind.None:
      return perspective2.kind === PerspectiveKind.None;
    case PerspectiveKind.Length:
      return perspective2.kind === PerspectiveKind.Length && lengthValueEq(perspective.value, perspective2.value);
  }
}

function equalsRotate(rotate: Rotate, rotate2: Rotate): boolean {
  switch (rotate.kind) {
    case RotateKind.None:
      return rotate2.kind === RotateKind.None;
    case RotateKind.Xyz:
      return (
        rotate2.kind === RotateKind.Xyz &&
        rotate.x === rotate2.x &&
        rotate.y === rotate2.y &&
        rotate.z === rotate2.z &&
        equalsAngle(rotate.angle, rotate2.angle)
      );
  }
}

function equalsScale(scale: Scale, scale2: Scale): boolean {
  switch (scale.kind) {
    case ScaleKind.None:
      return scale2.kind === ScaleKind.None;
    case ScaleKind.Xyz:
      return (
        scale2.kind === ScaleKind.Xyz &&
        equalsNumberOrPercentage(scale.x, scale2.x) &&
        equalsNumberOrPercentage(scale.y, scale2.y) &&
        equalsNumberOrPercentage(scale.z, scale2.z)
      );
  }
}

function equalsTransform(transform: Transform, transform2: Transform): boolean {
  switch (transform.kind) {
    case TransformTag.Translate:
      return (
        transform2.kind === TransformTag.Translate &&
        dimensionPercentageEq_136(transform.x, transform2.x, lengthValueEq) &&
        dimensionPercentageEq_136(transform.y, transform2.y, lengthValueEq)
      );
    case TransformTag.TranslateX:
      return transform2.kind === TransformTag.TranslateX && dimensionPercentageEq_136(transform.value, transform2.value, lengthValueEq);
    case TransformTag.TranslateY:
      return transform2.kind === TransformTag.TranslateY && dimensionPercentageEq_136(transform.value, transform2.value, lengthValueEq);
    case TransformTag.TranslateZ:
      return transform2.kind === TransformTag.TranslateZ && lengthValueEq(transform.value, transform2.value);
    case TransformTag.Translate3d:
      return (
        transform2.kind === TransformTag.Translate3d &&
        dimensionPercentageEq_136(transform.x, transform2.x, lengthValueEq) &&
        dimensionPercentageEq_136(transform.y, transform2.y, lengthValueEq) &&
        lengthValueEq(transform.z, transform2.z)
      );
    case TransformTag.Scale:
      return (
        transform2.kind === TransformTag.Scale &&
        equalsNumberOrPercentage(transform.x, transform2.x) &&
        equalsNumberOrPercentage(transform.y, transform2.y)
      );
    case TransformTag.ScaleX:
      return transform2.kind === TransformTag.ScaleX && equalsNumberOrPercentage(transform.value, transform2.value);
    case TransformTag.ScaleY:
      return transform2.kind === TransformTag.ScaleY && equalsNumberOrPercentage(transform.value, transform2.value);
    case TransformTag.ScaleZ:
      return transform2.kind === TransformTag.ScaleZ && equalsNumberOrPercentage(transform.value, transform2.value);
    case TransformTag.Scale3d:
      return (
        transform2.kind === TransformTag.Scale3d &&
        equalsNumberOrPercentage(transform.x, transform2.x) &&
        equalsNumberOrPercentage(transform.y, transform2.y) &&
        equalsNumberOrPercentage(transform.z, transform2.z)
      );
    case TransformTag.Rotate:
      return transform2.kind === TransformTag.Rotate && equalsAngle(transform.value, transform2.value);
    case TransformTag.RotateX:
      return transform2.kind === TransformTag.RotateX && equalsAngle(transform.value, transform2.value);
    case TransformTag.RotateY:
      return transform2.kind === TransformTag.RotateY && equalsAngle(transform.value, transform2.value);
    case TransformTag.RotateZ:
      return transform2.kind === TransformTag.RotateZ && equalsAngle(transform.value, transform2.value);
    case TransformTag.Rotate3d:
      return (
        transform2.kind === TransformTag.Rotate3d &&
        transform.x === transform2.x &&
        transform.y === transform2.y &&
        transform.z === transform2.z &&
        equalsAngle(transform.angle, transform2.angle)
      );
    case TransformTag.Skew:
      return transform2.kind === TransformTag.Skew && equalsAngle(transform.x, transform2.x) && equalsAngle(transform.y, transform2.y);
    case TransformTag.SkewX:
      return transform2.kind === TransformTag.SkewX && equalsAngle(transform.value, transform2.value);
    case TransformTag.SkewY:
      return transform2.kind === TransformTag.SkewY && equalsAngle(transform.value, transform2.value);
    case TransformTag.Perspective:
      return transform2.kind === TransformTag.Perspective && lengthValueEq(transform.value, transform2.value);
    case TransformTag.Matrix:
      return transform2.kind === TransformTag.Matrix && transform.value.equals(transform2.value);
    case TransformTag.Matrix3d:
      return transform2.kind === TransformTag.Matrix3d && transform.value.equals(transform2.value);
  }
}

function equalsTranslate(translate: Translate, translate2: Translate): boolean {
  switch (translate.kind) {
    case TranslateKind.None:
      return translate2.kind === TranslateKind.None;
    case TranslateKind.Xyz:
      return (
        translate2.kind === TranslateKind.Xyz &&
        dimensionPercentageEq_136(translate.x, translate2.x, lengthValueEq) &&
        dimensionPercentageEq_136(translate.y, translate2.y, lengthValueEq) &&
        lengthValueEq(translate.z, translate2.z)
      );
  }
}

/** A value for the [transform](https://www.w3.org/TR/2019/CR-css-transforms-1-20190214/#propdef-transform) property. */
export class TransformList implements Value {
  constructor(readonly v: Pinned<Vec<Transform>>) {}

  clone(): TransformList {
    return new TransformList(vecOf(this.v.all().map(x => cloneTransform(x))));
  }

  equals(transformList: TransformList): boolean {
    return isSameList<Transform>(this.v.all(), transformList.v.all(), (x, y) => equalsTransform(x, y));
  }

  deepClone(): TransformList {
    "use inline";
    // `Transform`/`TransformList` deep-clone via `#[derive(Clone)]`: payloads
    // with heap variants (`LengthPercentage`/`Length` `Calc(Box<..>)`) clone
    // deeply onto the global heap.
    return this.clone();
  }

  static parse(input: Pinned<Parser>): TransformList {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("none"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) return new TransformList(new Vec<Transform>());
    input.skipWhitespace();
    const results = pinned(new Vec<Transform>());
    const first = transformParse(input);
    results.push(first);
    for (;;) {
      input.skipWhitespace();
      const result = caught(() => input.tryParse<Transform>(transformParse), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) results.push(result);
      else return new TransformList(results);
    }
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.v.length === 0) return dest.writeStrString("none");
    // TODO: Re-enable with a better solution
    //       See: https://github.com/parcel-bundler/lightningcss/issues/288
    // (The original lightningcss size-comparison was already disabled upstream.)
    return this.toCssBase(dest);
  }

  toCssBase(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    for (const item of this.v.all()) {
      const result = transformToCss(item, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  eql(other: TransformList): boolean {
    return this.equals(other);
  }

  deepCloneDeepClone(): TransformList {
    "use inline";
    return this.deepClone();
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): TransformList {
    return TransformList.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** An individual transform function (https://www.w3.org/TR/2019/CR-css-transforms-1-20190214/#two-d-transform-functions). */
export const enum TransformTag {
  /** A 2D translation. */
  Translate,
  /** A translation in the X direction. */
  TranslateX,
  /** A translation in the Y direction. */
  TranslateY,
  /** A translation in the Z direction. */
  TranslateZ,
  /** A 3D translation. */
  Translate3d,
  /** A 2D scale. */
  Scale,
  /** A scale in the X direction. */
  ScaleX,
  /** A scale in the Y direction. */
  ScaleY,
  /** A scale in the Z direction. */
  ScaleZ,
  /** A 3D scale. */
  Scale3d,
  /** A 2D rotation. */
  Rotate,
  /** A rotation around the X axis. */
  RotateX,
  /** A rotation around the Y axis. */
  RotateY,
  /** A rotation around the Z axis. */
  RotateZ,
  /** A 3D rotation. */
  Rotate3d,
  /** A 2D skew. */
  Skew,
  /** A skew along the X axis. */
  SkewX,
  /** A skew along the Y axis. */
  SkewY,
  /** A perspective transform. */
  Perspective,
  /** A 2D matrix transform. */
  Matrix,
  /** A 3D matrix transform. */
  Matrix3d,
}
export type Transform =
  | { readonly kind: TransformTag.Translate; readonly x: DimensionPercentage<LengthValue>; readonly y: DimensionPercentage<LengthValue> }
  | { readonly kind: TransformTag.TranslateX; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: TransformTag.TranslateY; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: TransformTag.TranslateZ; readonly value: LengthValue }
  | {
      readonly kind: TransformTag.Translate3d;
      readonly x: DimensionPercentage<LengthValue>;
      readonly y: DimensionPercentage<LengthValue>;
      readonly z: LengthValue;
    }
  | { readonly kind: TransformTag.Scale; readonly x: NumberOrPercentage; readonly y: NumberOrPercentage }
  | { readonly kind: TransformTag.ScaleX; readonly value: NumberOrPercentage }
  | { readonly kind: TransformTag.ScaleY; readonly value: NumberOrPercentage }
  | { readonly kind: TransformTag.ScaleZ; readonly value: NumberOrPercentage }
  | { readonly kind: TransformTag.Scale3d; readonly x: NumberOrPercentage; readonly y: NumberOrPercentage; readonly z: NumberOrPercentage }
  | { readonly kind: TransformTag.Rotate; readonly value: Angle }
  | { readonly kind: TransformTag.RotateX; readonly value: Angle }
  | { readonly kind: TransformTag.RotateY; readonly value: Angle }
  | { readonly kind: TransformTag.RotateZ; readonly value: Angle }
  | { readonly kind: TransformTag.Rotate3d; readonly x: f32; readonly y: f32; readonly z: f32; readonly angle: Angle }
  | { readonly kind: TransformTag.Skew; readonly x: Angle; readonly y: Angle }
  | { readonly kind: TransformTag.SkewX; readonly value: Angle }
  | { readonly kind: TransformTag.SkewY; readonly value: Angle }
  | { readonly kind: TransformTag.Perspective; readonly value: LengthValue }
  | { readonly kind: TransformTag.Matrix; readonly value: Matrix }
  | { readonly kind: TransformTag.Matrix3d; readonly value: Matrix3d };

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords37GetAsciiCaseInsensitive(key: Bytes): TransformStyle | null {
  if (isTextInAnyCase(key, "flat")) return TransformStyle.Flat;
  if (isTextInAnyCase(key, "preserve-3d")) return TransformStyle.Preserve3d;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords38GetAsciiCaseInsensitive(key: Bytes): TransformBox | null {
  switch (key.length) {
    case 8:
      if (isTextInAnyCase(key, "fill-box")) return TransformBox.FillBox;
      if (isTextInAnyCase(key, "view-box")) return TransformBox.ViewBox;
      break;
    case 10:
      if (isTextInAnyCase(key, "border-box")) return TransformBox.BorderBox;
      if (isTextInAnyCase(key, "stroke-box")) return TransformBox.StrokeBox;
      break;
    case 11:
      if (isTextInAnyCase(key, "content-box")) return TransformBox.ContentBox;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords39GetAsciiCaseInsensitive(key: Bytes): BackfaceVisibility | null {
  if (isTextInAnyCase(key, "visible")) return BackfaceVisibility.Visible;
  if (isTextInAnyCase(key, "hidden")) return BackfaceVisibility.Hidden;
  return null;
}

export function transformParse(input: Pinned<Parser>): Transform {
  const function_ = input.expectFunction();
  return input.parseNestedBlock(i => {
    const location = i.currentSourceLocation();
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("matrix"))) {
      const a = cssNumberFnsParse(i);
      i.expectComma();
      const b = cssNumberFnsParse(i);
      i.expectComma();
      const c = cssNumberFnsParse(i);
      i.expectComma();
      const d = cssNumberFnsParse(i);
      i.expectComma();
      const e = cssNumberFnsParse(i);
      i.expectComma();
      return { kind: TransformTag.Matrix, value: new Matrix(a, b, c, d, e, cssNumberFnsParse(i)) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("matrix3d"))) {
      const m11 = cssNumberFnsParse(i);
      i.expectComma();
      const m12 = cssNumberFnsParse(i);
      i.expectComma();
      const m13 = cssNumberFnsParse(i);
      i.expectComma();
      const m14 = cssNumberFnsParse(i);
      i.expectComma();
      const m21 = cssNumberFnsParse(i);
      i.expectComma();
      const m22 = cssNumberFnsParse(i);
      i.expectComma();
      const m23 = cssNumberFnsParse(i);
      i.expectComma();
      const m24 = cssNumberFnsParse(i);
      i.expectComma();
      const m31 = cssNumberFnsParse(i);
      i.expectComma();
      const m32 = cssNumberFnsParse(i);
      i.expectComma();
      const m33 = cssNumberFnsParse(i);
      i.expectComma();
      const m34 = cssNumberFnsParse(i);
      i.expectComma();
      const m41 = cssNumberFnsParse(i);
      i.expectComma();
      const m42 = cssNumberFnsParse(i);
      i.expectComma();
      const m43 = cssNumberFnsParse(i);
      i.expectComma();
      const m44 = cssNumberFnsParse(i);
      return {
        kind: TransformTag.Matrix3d,
        value: new Matrix3d(m11, m12, m13, m14, m21, m22, m23, m24, m31, m32, m33, m34, m41, m42, m43, m44),
      };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("translate"))) {
      const x = dimensionPercentageParse(i);
      let result: true | ThrownParseErrorParserError;
      try {
        i.tryParseAParserVoid(p => {
          p.expectComma();
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) return { kind: TransformTag.Translate, x, y: dimensionPercentageParse(i) };
      return { kind: TransformTag.Translate, x, y: dimensionPercentageZero() };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("translatex"))) {
      return { kind: TransformTag.TranslateX, value: dimensionPercentageParse(i) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("translatey"))) {
      return { kind: TransformTag.TranslateY, value: dimensionPercentageParse(i) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("translatez"))) {
      const z = lengthValueParse(i);
      return { kind: TransformTag.TranslateZ, value: z };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("translate3d"))) {
      const x = dimensionPercentageParse(i);
      i.expectComma();
      const y = dimensionPercentageParse(i);
      i.expectComma();
      const z = lengthValueParse(i);
      return { kind: TransformTag.Translate3d, x, y, z };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("scale"))) {
      const x = numberOrPercentageParse(i);
      let result: true | ThrownParseErrorParserError;
      try {
        i.tryParseAParserVoid(p => {
          p.expectComma();
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) return { kind: TransformTag.Scale, x, y: numberOrPercentageParse(i) };
      // `NumberOrPercentage` is POD.
      return { kind: TransformTag.Scale, x, y: x };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("scalex"))) {
      return { kind: TransformTag.ScaleX, value: numberOrPercentageParse(i) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("scaley"))) {
      return { kind: TransformTag.ScaleY, value: numberOrPercentageParse(i) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("scalez"))) {
      const z = numberOrPercentageParse(i);
      return { kind: TransformTag.ScaleZ, value: z };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("scale3d"))) {
      const x = numberOrPercentageParse(i);
      i.expectComma();
      const y = numberOrPercentageParse(i);
      i.expectComma();
      const z = numberOrPercentageParse(i);
      return { kind: TransformTag.Scale3d, x, y, z };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rotate"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.Rotate, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rotatex"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.RotateX, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rotatey"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.RotateY, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rotatez"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.RotateZ, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rotate3d"))) {
      const x = cssNumberFnsParse(i);
      i.expectComma();
      const y = cssNumberFnsParse(i);
      i.expectComma();
      const z = cssNumberFnsParse(i);
      i.expectComma();
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.Rotate3d, x, y, z, angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("skew"))) {
      const x = angleParseWithUnitlessZero(i);
      let result: true | ThrownParseErrorParserError;
      try {
        i.tryParseAParserVoid(p => {
          p.expectComma();
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) return { kind: TransformTag.Skew, x, y: angleParseWithUnitlessZero(i) };
      return { kind: TransformTag.Skew, x, y: { kind: AngleKind.Deg, value: Math.fround(0) } };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("skewx"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.SkewX, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("skewy"))) {
      const angle = angleParseWithUnitlessZero(i);
      return { kind: TransformTag.SkewY, value: angle };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("perspective"))) {
      const len = lengthValueParse(i);
      return { kind: TransformTag.Perspective, value: len };
    }
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: function_ }));
  });
}

export function perspectiveEql(self: Perspective, other: Perspective): boolean {
  return equalsPerspective(self, other);
}

export function rotateEql(self: Rotate, other: Rotate): boolean {
  return equalsRotate(self, other);
}

export function scaleEql(self: Scale, other: Scale): boolean {
  return equalsScale(self, other);
}

export function translateEql(self: Translate, other: Translate): boolean {
  return equalsTranslate(self, other);
}

export function transformToCss(self: Transform, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case TransformTag.Translate: {
      const { x, y } = self;
      if (dest.minify && dimensionPercentageIsZero(x, lengthValueZeroIsZero) && !dimensionPercentageIsZero(y, lengthValueZeroIsZero)) {
        const result = dest.writeStrString("translateY(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const result = dest.writeStrString("translate(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
        if (!dimensionPercentageIsZero(y, lengthValueZeroIsZero)) {
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
          const css = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
          if (css instanceof ThrownPrintErr) return css;
        }
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.TranslateX: {
      const x = self.value;
      const result = dest.writeStrString(dest.minify ? "translate(" : "translateX(");
      if (result instanceof ThrownPrintErr) return result;
      const css = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.TranslateY: {
      const y = self.value;
      const result = dest.writeStrString("translateY(");
      if (result instanceof ThrownPrintErr) return result;
      const css = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.TranslateZ: {
      const z = self.value;
      const result = dest.writeStrString("translateZ(");
      if (result instanceof ThrownPrintErr) return result;
      const css = lengthValueToCss(z, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Translate3d: {
      const { x, y, z } = self;
      if (
        dest.minify &&
        !dimensionPercentageIsZero(x, lengthValueZeroIsZero) &&
        dimensionPercentageIsZero(y, lengthValueZeroIsZero) &&
        lengthValueIsZero(z)
      ) {
        const result = dest.writeStrString("translate(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
      } else if (
        dest.minify &&
        dimensionPercentageIsZero(x, lengthValueZeroIsZero) &&
        !dimensionPercentageIsZero(y, lengthValueZeroIsZero) &&
        lengthValueIsZero(z)
      ) {
        const result = dest.writeStrString("translateY(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
      } else if (
        dest.minify &&
        dimensionPercentageIsZero(x, lengthValueZeroIsZero) &&
        dimensionPercentageIsZero(y, lengthValueZeroIsZero) &&
        !lengthValueIsZero(z)
      ) {
        const result = dest.writeStrString("translateZ(");
        if (result instanceof ThrownPrintErr) return result;
        const css = lengthValueToCss(z, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && lengthValueIsZero(z)) {
        const result = dest.writeStrString("translate(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css2 instanceof ThrownPrintErr) return css2;
      } else {
        const result = dest.writeStrString("translate3d(");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css2 instanceof ThrownPrintErr) return css2;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const css3 = lengthValueToCss(z, dest);
        if (css3 instanceof ThrownPrintErr) return css3;
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.Scale: {
      const { x: sx, y: sy } = self;
      const this_ = numberOrPercentageIntoF32(sx);
      const f322 = numberOrPercentageIntoF32(sy);
      if (dest.minify && this_ === Math.fround(1) && f322 !== Math.fround(1)) {
        const result = dest.writeStrString("scaleY(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(f322, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && this_ !== Math.fround(1) && f322 === Math.fround(1)) {
        const result = dest.writeStrString("scaleX(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const result = dest.writeStrString("scale(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
        if (f322 !== this_) {
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
          const css = cssNumberFnsToCss(f322, dest);
          if (css instanceof ThrownPrintErr) return css;
        }
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.ScaleX: {
      const percentageNumberOrPercentage = self.value;
      const result = dest.writeStrString("scaleX(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(numberOrPercentageIntoF32(percentageNumberOrPercentage), dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.ScaleY: {
      const percentageNumberOrPercentage = self.value;
      const result = dest.writeStrString("scaleY(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(numberOrPercentageIntoF32(percentageNumberOrPercentage), dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.ScaleZ: {
      const z = self.value;
      const result = dest.writeStrString("scaleZ(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(numberOrPercentageIntoF32(z), dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Scale3d: {
      const { x: sx, y: sy, z: sz } = self;
      const this_ = numberOrPercentageIntoF32(sx);
      const f322 = numberOrPercentageIntoF32(sy);
      const z = numberOrPercentageIntoF32(sz);
      if (dest.minify && z === Math.fround(1) && this_ === f322) {
        const result = dest.writeStrString("scale(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && this_ !== Math.fround(1) && f322 === Math.fround(1) && z === Math.fround(1)) {
        const result = dest.writeStrString("scaleX(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && this_ === Math.fround(1) && f322 !== Math.fround(1) && z === Math.fround(1)) {
        const result = dest.writeStrString("scaleY(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(f322, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && this_ === Math.fround(1) && f322 === Math.fround(1) && z !== Math.fround(1)) {
        const result = dest.writeStrString("scaleZ(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(z, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else if (dest.minify && z === Math.fround(1)) {
        const result = dest.writeStrString("scale(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = cssNumberFnsToCss(f322, dest);
        if (css2 instanceof ThrownPrintErr) return css2;
      } else {
        const result = dest.writeStrString("scale3d(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(this_, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = cssNumberFnsToCss(f322, dest);
        if (css2 instanceof ThrownPrintErr) return css2;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const css3 = cssNumberFnsToCss(z, dest);
        if (css3 instanceof ThrownPrintErr) return css3;
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.Rotate: {
      const angle = self.value;
      const result = dest.writeStrString("rotate(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.RotateX: {
      const angle = self.value;
      const result = dest.writeStrString("rotateX(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.RotateY: {
      const angle = self.value;
      const result = dest.writeStrString("rotateY(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.RotateZ: {
      const angle = self.value;
      const result = dest.writeStrString(dest.minify ? "rotate(" : "rotateZ(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Rotate3d: {
      const { x, y, z, angle } = self;
      if (dest.minify && x === Math.fround(1) && y === Math.fround(0) && z === Math.fround(0)) {
        const result = dest.writeStrString("rotateX(");
        if (result instanceof ThrownPrintErr) return result;
        const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
        if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      } else if (dest.minify && x === Math.fround(0) && y === Math.fround(1) && z === Math.fround(0)) {
        const result = dest.writeStrString("rotateY(");
        if (result instanceof ThrownPrintErr) return result;
        const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
        if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      } else if (dest.minify && x === Math.fround(0) && y === Math.fround(0) && z === Math.fround(1)) {
        const result = dest.writeStrString("rotate(");
        if (result instanceof ThrownPrintErr) return result;
        const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
        if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      } else {
        const result = dest.writeStrString("rotate3d(");
        if (result instanceof ThrownPrintErr) return result;
        const css = cssNumberFnsToCss(x, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css2 = cssNumberFnsToCss(y, dest);
        if (css2 instanceof ThrownPrintErr) return css2;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const css3 = cssNumberFnsToCss(z, dest);
        if (css3 instanceof ThrownPrintErr) return css3;
        const delim2 = dest.delim(ch(","), false);
        if (delim2 instanceof ThrownPrintErr) return delim2;
        const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
        if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.Skew: {
      const { x, y } = self;
      if (dest.minify && angleIsZero(x) && !angleIsZero(y)) {
        const result = dest.writeStrString("skewY(");
        if (result instanceof ThrownPrintErr) return result;
        const cssWithUnitlessZero = angleToCssWithUnitlessZero(y, dest);
        if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      } else {
        const result = dest.writeStrString("skew(");
        if (result instanceof ThrownPrintErr) return result;
        const css = angleToCss(x, dest);
        if (css instanceof ThrownPrintErr) return css;
        if (!angleIsZero(y)) {
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
          const cssWithUnitlessZero = angleToCssWithUnitlessZero(y, dest);
          if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
        }
      }
      const result = dest.writeChar(ch(")"));
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case TransformTag.SkewX: {
      const angle = self.value;
      const result = dest.writeStrString(dest.minify ? "skew(" : "skewX(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.SkewY: {
      const angle = self.value;
      const result = dest.writeStrString("skewY(");
      if (result instanceof ThrownPrintErr) return result;
      const cssWithUnitlessZero = angleToCssWithUnitlessZero(angle, dest);
      if (cssWithUnitlessZero instanceof ThrownPrintErr) return cssWithUnitlessZero;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Perspective: {
      const len = self.value;
      const result = dest.writeStrString("perspective(");
      if (result instanceof ThrownPrintErr) return result;
      const css = lengthValueToCss(len, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Matrix: {
      const m = self.value;
      const result = dest.writeStrString("matrix(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(m.a, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css2 = cssNumberFnsToCss(m.b, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      const destDelim = dest.delim(ch(","), false);
      if (destDelim instanceof ThrownPrintErr) return destDelim;
      const css3 = cssNumberFnsToCss(m.c, dest);
      if (css3 instanceof ThrownPrintErr) return css3;
      const delim2 = dest.delim(ch(","), false);
      if (delim2 instanceof ThrownPrintErr) return delim2;
      const css4 = cssNumberFnsToCss(m.d, dest);
      if (css4 instanceof ThrownPrintErr) return css4;
      const delim3 = dest.delim(ch(","), false);
      if (delim3 instanceof ThrownPrintErr) return delim3;
      const css5 = cssNumberFnsToCss(m.e, dest);
      if (css5 instanceof ThrownPrintErr) return css5;
      const delim4 = dest.delim(ch(","), false);
      if (delim4 instanceof ThrownPrintErr) return delim4;
      const css6 = cssNumberFnsToCss(m.f, dest);
      if (css6 instanceof ThrownPrintErr) return css6;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case TransformTag.Matrix3d: {
      const m = self.value;
      const result = dest.writeStrString("matrix3d(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssNumberFnsToCss(m.m11, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css2 = cssNumberFnsToCss(m.m12, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      const destDelim = dest.delim(ch(","), false);
      if (destDelim instanceof ThrownPrintErr) return destDelim;
      const css3 = cssNumberFnsToCss(m.m13, dest);
      if (css3 instanceof ThrownPrintErr) return css3;
      const delim2 = dest.delim(ch(","), false);
      if (delim2 instanceof ThrownPrintErr) return delim2;
      const css4 = cssNumberFnsToCss(m.m14, dest);
      if (css4 instanceof ThrownPrintErr) return css4;
      const delim3 = dest.delim(ch(","), false);
      if (delim3 instanceof ThrownPrintErr) return delim3;
      const css5 = cssNumberFnsToCss(m.m21, dest);
      if (css5 instanceof ThrownPrintErr) return css5;
      const delim4 = dest.delim(ch(","), false);
      if (delim4 instanceof ThrownPrintErr) return delim4;
      const css6 = cssNumberFnsToCss(m.m22, dest);
      if (css6 instanceof ThrownPrintErr) return css6;
      const delim5 = dest.delim(ch(","), false);
      if (delim5 instanceof ThrownPrintErr) return delim5;
      const css7 = cssNumberFnsToCss(m.m23, dest);
      if (css7 instanceof ThrownPrintErr) return css7;
      const delim6 = dest.delim(ch(","), false);
      if (delim6 instanceof ThrownPrintErr) return delim6;
      const css8 = cssNumberFnsToCss(m.m24, dest);
      if (css8 instanceof ThrownPrintErr) return css8;
      const delim7 = dest.delim(ch(","), false);
      if (delim7 instanceof ThrownPrintErr) return delim7;
      const css9 = cssNumberFnsToCss(m.m31, dest);
      if (css9 instanceof ThrownPrintErr) return css9;
      const delim8 = dest.delim(ch(","), false);
      if (delim8 instanceof ThrownPrintErr) return delim8;
      const css10 = cssNumberFnsToCss(m.m32, dest);
      if (css10 instanceof ThrownPrintErr) return css10;
      const delim9 = dest.delim(ch(","), false);
      if (delim9 instanceof ThrownPrintErr) return delim9;
      const css11 = cssNumberFnsToCss(m.m33, dest);
      if (css11 instanceof ThrownPrintErr) return css11;
      const delim10 = dest.delim(ch(","), false);
      if (delim10 instanceof ThrownPrintErr) return delim10;
      const css12 = cssNumberFnsToCss(m.m34, dest);
      if (css12 instanceof ThrownPrintErr) return css12;
      const delim11 = dest.delim(ch(","), false);
      if (delim11 instanceof ThrownPrintErr) return delim11;
      const css13 = cssNumberFnsToCss(m.m41, dest);
      if (css13 instanceof ThrownPrintErr) return css13;
      const delim12 = dest.delim(ch(","), false);
      if (delim12 instanceof ThrownPrintErr) return delim12;
      const css14 = cssNumberFnsToCss(m.m42, dest);
      if (css14 instanceof ThrownPrintErr) return css14;
      const delim13 = dest.delim(ch(","), false);
      if (delim13 instanceof ThrownPrintErr) return delim13;
      const css15 = cssNumberFnsToCss(m.m43, dest);
      if (css15 instanceof ThrownPrintErr) return css15;
      const delim14 = dest.delim(ch(","), false);
      if (delim14 instanceof ThrownPrintErr) return delim14;
      const css16 = cssNumberFnsToCss(m.m44, dest);
      if (css16 instanceof ThrownPrintErr) return css16;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
  }
  return true;
}

export function transformDeepClone(self: Transform): Transform {
  "use inline";
  // All payload types deep-clone via `#[derive(Clone)]` — `Calc` variants
  // of `LengthPercentage`/`Length` are `Box`ed and clone deeply onto the
  // global heap.
  return cloneTransform(self);
}

/** A 2D matrix. */
class Matrix implements Value {
  constructor(
    readonly a: f32,
    readonly b: f32,
    readonly c: f32,
    readonly d: f32,
    readonly e: f32,
    readonly f: f32,
  ) {}

  equals(matrix: Matrix): boolean {
    return (
      this.a === matrix.a && this.b === matrix.b && this.c === matrix.c && this.d === matrix.d && this.e === matrix.e && this.f === matrix.f
    );
  }
}

/** A 3D matrix. */
class Matrix3d implements Value {
  constructor(
    readonly m11: f32,
    readonly m12: f32,
    readonly m13: f32,
    readonly m14: f32,
    readonly m21: f32,
    readonly m22: f32,
    readonly m23: f32,
    readonly m24: f32,
    readonly m31: f32,
    readonly m32: f32,
    readonly m33: f32,
    readonly m34: f32,
    readonly m41: f32,
    readonly m42: f32,
    readonly m43: f32,
    readonly m44: f32,
  ) {}

  equals(matrix3d: Matrix3d): boolean {
    return (
      this.m11 === matrix3d.m11 &&
      this.m12 === matrix3d.m12 &&
      this.m13 === matrix3d.m13 &&
      this.m14 === matrix3d.m14 &&
      this.m21 === matrix3d.m21 &&
      this.m22 === matrix3d.m22 &&
      this.m23 === matrix3d.m23 &&
      this.m24 === matrix3d.m24 &&
      this.m31 === matrix3d.m31 &&
      this.m32 === matrix3d.m32 &&
      this.m33 === matrix3d.m33 &&
      this.m34 === matrix3d.m34 &&
      this.m41 === matrix3d.m41 &&
      this.m42 === matrix3d.m42 &&
      this.m43 === matrix3d.m43 &&
      this.m44 === matrix3d.m44
    );
  }
}

function strFromTransformStyle(v: TransformStyle): string {
  "use inline";
  if (v === TransformStyle.Flat) return "flat";
  return "preserve-3d";
}

function transformStyleFromAsciiCaseInsensitive(ident: Bytes): TransformStyle | null {
  return keywords37GetAsciiCaseInsensitive(ident);
}

export function transformStyleParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): TransformStyle {
  return EnumPropertyParse<TransformStyle>(input, transformStyleFromAsciiCaseInsensitive);
}

export function transformStyleToCss(self: TransformStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromTransformStyle);
}

function strFromTransformBox(v: TransformBox): string {
  "use inline";
  switch (v) {
    case TransformBox.ContentBox:
      return "content-box";
    case TransformBox.BorderBox:
      return "border-box";
    case TransformBox.FillBox:
      return "fill-box";
    case TransformBox.StrokeBox:
      return "stroke-box";
    default:
      return "view-box";
  }
}

function transformBoxFromAsciiCaseInsensitive(ident: Bytes): TransformBox | null {
  return keywords38GetAsciiCaseInsensitive(ident);
}

export function transformBoxParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): TransformBox {
  return EnumPropertyParse<TransformBox>(input, transformBoxFromAsciiCaseInsensitive);
}

export function transformBoxToCss(self: TransformBox, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<TransformBox>(self, dest, strFromTransformBox);
}

function backfaceVisibilityFromAsciiCaseInsensitive(ident: Bytes): BackfaceVisibility | null {
  return keywords39GetAsciiCaseInsensitive(ident);
}

export function backfaceVisibilityParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BackfaceVisibility {
  return EnumPropertyParse<BackfaceVisibility>(input, backfaceVisibilityFromAsciiCaseInsensitive);
}

export function backfaceVisibilityToCss(self: BackfaceVisibility, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromBackfaceVisibility);
}

function strFromBackfaceVisibility(v: BackfaceVisibility): string {
  "use inline";
  if (v === BackfaceVisibility.Visible) return "visible";
  return "hidden";
}

function perspectiveParse(input: Pinned<Parser>): Perspective {
  let result: Perspective | ThrownParseErrorParserError;
  try {
    result = input.tryParse<Perspective>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("none"))) return { kind: PerspectiveKind.None };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: PerspectiveKind.Length, value: lengthValueParse(input) };
}

export function perspectiveParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): Perspective {
  return perspectiveParse(input);
}

export function perspectiveToCss(self: Perspective, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === PerspectiveKind.None) return dest.writeStr(letters("none"));
  const inner = self.value;
  return lengthValueToCssToCss(inner, dest);
}

/** A value for the perspective property. */
export const enum PerspectiveKind {
  /** No perspective transform is applied. */
  None,
  /** Distance to the center of projection. */
  Length,
}
export type Perspective = { readonly kind: PerspectiveKind.None } | { readonly kind: PerspectiveKind.Length; readonly value: LengthValue };

/** A value for the [translate](https://drafts.csswg.org/css-transforms-2/#propdef-translate) property. */
export const enum TranslateKind {
  /** The "none" keyword. */
  None,
  /** The x, y, and z translations. */
  Xyz,
}
export type Translate =
  | { readonly kind: TranslateKind.None }
  | {
      readonly kind: TranslateKind.Xyz;
      readonly x: DimensionPercentage<LengthValue>;
      readonly y: DimensionPercentage<LengthValue>;
      readonly z: LengthValue;
    };

export function translateParse(input: Pinned<Parser>): Translate {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("none"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: TranslateKind.None };
  const x = dimensionPercentageParse(input);
  const y = caught(() => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse), ThrownParseErrorParserError);
  let z: LengthValue | null;
  if (!(y instanceof ThrownParseErrorParserError)) {
    try {
      z = input.tryParse<LengthValue>(lengthValueParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      z = null;
    }
  } else {
    z = null;
  }
  let dimensionPercentage: DimensionPercentage<LengthValue>;
  try {
    if (y instanceof ThrownParseErrorParserError) throw y;
    dimensionPercentage = y;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    dimensionPercentage = dimensionPercentageZero();
  }
  return { kind: TranslateKind.Xyz, x, y: dimensionPercentage, z: z ?? lengthValueZero() };
}

export function translateToCss(self: Translate, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === TranslateKind.None) {
    const result = dest.writeStrString("none");
    if (result instanceof ThrownPrintErr) return result;
  } else {
    const { x, y, z } = self;
    const result = dimensionPercentageToCss(x, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
    if (result instanceof ThrownPrintErr) return result;
    if (!dimensionPercentageIsZero(y, lengthValueZeroIsZero) || !lengthValueIsZero(z)) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = dimensionPercentageToCss(y, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      if (css instanceof ThrownPrintErr) return css;
      if (!lengthValueIsZero(z)) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = lengthValueToCss(z, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
  }
  return true;
}

export function translateDeepClone(self: Translate): Translate {
  "use inline";
  // `LengthPercentage` is `Clone`-via-derive; a plain clone suffices.
  return cloneTranslate(self);
}

/** A value for the [rotate](https://drafts.csswg.org/css-transforms-2/#propdef-rotate) property. */
export const enum RotateKind {
  /** The "none" keyword. Unlike `0deg`, it creates no stacking context or containing block. */
  None,
  /** A rotation around an axis. */
  Xyz,
}
export type Rotate =
  | { readonly kind: RotateKind.None }
  | { readonly kind: RotateKind.Xyz; readonly x: f32; readonly y: f32; readonly z: f32; readonly angle: Angle };

export function rotateParse(input: Pinned<Parser>): Rotate {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("none"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: RotateKind.None };
  const angle = caught(() => input.tryParse<Angle>(angleParse), ThrownParseErrorParserError, spareParseErrorParserError);
  let xyz2: Xyz | ThrownParseErrorParserError;
  try {
    xyz2 = input.tryParse<Xyz>(i => {
      const location = i.currentSourceLocation();
      const ident = i.expectIdent();
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("x"))) return new Xyz(Math.fround(1), Math.fround(0), Math.fround(0));
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("y"))) return new Xyz(Math.fround(0), Math.fround(1), Math.fround(0));
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("z"))) return new Xyz(Math.fround(0), Math.fround(0), Math.fround(1));
      throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    xyz2 = e;
  }
  let xyz: Xyz;
  if (!(xyz2 instanceof ThrownParseErrorParserError)) {
    xyz = xyz2;
  } else {
    const xyz2 = new Xyz(Math.fround(0), Math.fround(0), Math.fround(1));
    let xyz3: Xyz;
    try {
      xyz3 = input.tryParse<Xyz>(i => {
        const parse2 = cssNumberFnsParse(i);
        const parse3 = cssNumberFnsParse(i);
        const z = cssNumberFnsParse(i);
        return new Xyz(parse2, parse3, z);
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      xyz3 = xyz2;
    }
    xyz = xyz3;
  }
  const finalAngle: Angle = !(angle instanceof ThrownParseErrorParserError) ? angle : angleParse(input);
  return { kind: RotateKind.Xyz, x: xyz.x, y: xyz.y, z: xyz.z, angle: finalAngle };
}

class Xyz implements Value {
  constructor(
    readonly x: f32,
    readonly y: f32,
    readonly z: f32,
  ) {}
}

export function rotateToCss(self: Rotate, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind !== RotateKind.Xyz) return dest.writeStrString("none");
  const { x, y, z, angle } = self;
  if (x === Math.fround(1) && y === Math.fround(0) && z === Math.fround(0)) {
    const result = dest.writeStrString("x ");
    if (result instanceof ThrownPrintErr) return result;
  } else if (x === Math.fround(0) && y === Math.fround(1) && z === Math.fround(0)) {
    const result = dest.writeStrString("y ");
    if (result instanceof ThrownPrintErr) return result;
  } else if (!(x === Math.fround(0) && y === Math.fround(0) && z === Math.fround(1))) {
    const result = cssNumberFnsToCss(x, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = cssNumberFnsToCss(y, dest);
    if (css instanceof ThrownPrintErr) return css;
    const destWriteChar = dest.writeChar(ch(" "));
    if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
    const css2 = cssNumberFnsToCss(z, dest);
    if (css2 instanceof ThrownPrintErr) return css2;
    const writeChar2 = dest.writeChar(ch(" "));
    if (writeChar2 instanceof ThrownPrintErr) return writeChar2;
  }
  return angleToCss(angle, dest);
}

/** A value for the [scale](https://drafts.csswg.org/css-transforms-2/#propdef-scale) property. */
export const enum ScaleKind {
  /** The "none" keyword. */
  None,
  /** Scale on the x, y, and z axis. */
  Xyz,
}
export type Scale =
  | { readonly kind: ScaleKind.None }
  | { readonly kind: ScaleKind.Xyz; readonly x: NumberOrPercentage; readonly y: NumberOrPercentage; readonly z: NumberOrPercentage };

export function scaleParse(input: Pinned<Parser>): Scale {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("none"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: ScaleKind.None };
  const x = numberOrPercentageParse(input);
  const y = caught(
    () => input.tryParse<NumberOrPercentage>(numberOrPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  let z: NumberOrPercentage | null;
  if (!(y instanceof ThrownParseErrorParserError)) {
    try {
      z = input.tryParse<NumberOrPercentage>(numberOrPercentageParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      z = null;
    }
  } else {
    z = null;
  }
  const numberOrPercentage: NumberOrPercentage = !(y instanceof ThrownParseErrorParserError) ? y : x;
  const numberOrPercentage2: NumberOrPercentage = z !== null ? z : { kind: NumberOrPercentageKind.Number, value: Math.fround(1) };
  return { kind: ScaleKind.Xyz, x, y: numberOrPercentage, z: numberOrPercentage2 };
}

export function scaleToCss(self: Scale, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === ScaleKind.None) {
    const result = dest.writeStrString("none");
    if (result instanceof ThrownPrintErr) return result;
  } else {
    const { x, y, z } = self;
    const result = numberOrPercentageToCss(x, dest);
    if (result instanceof ThrownPrintErr) return result;
    const zVal = numberOrPercentageIntoF32(z);
    if (!equalsNumberOrPercentage(y, x) || zVal !== Math.fround(1)) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = numberOrPercentageToCss(y, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (zVal !== Math.fround(1)) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = numberOrPercentageToCss(z, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
  }
  return true;
}

export class TransformHandler implements Value {
  constructor(
    public transform: [TransformList, VendorPrefix] | null,
    public translate: Translate | null,
    public rotate: Rotate | null,
    public scale: Scale | null,
    public hasAny: boolean,
  ) {}

  static default(): TransformHandler {
    return new TransformHandler(/* transform */ null, /* translate */ null, /* rotate */ null, /* scale */ null, /* hasAny */ false);
  }

  handleProperty(
    this: Pinned<TransformHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.Transform: {
        const [transformVal, vp] = property.value;
        // If two vendor prefixes for the same property have different
        // values, we need to flush what we have immediately to preserve order.
        // Compute the predicate first, then act, so no borrow of
        // self.transform is held across self.flush().
        const current = this.transform;
        const needsFlush = current !== null && !current[0].equals(transformVal) && (current[1] & vp) !== vp;
        if (needsFlush) this.flush(dest, context);
        // Otherwise, update the value and add the prefix.
        if (this.transform !== null) {
          this.transform = [transformVal.deepClone(), this.transform[1] | vp];
        } else {
          this.transform = [transformVal.deepClone(), vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.Translate: {
        const val = property.value;
        this.translate = translateDeepClone(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Rotate: {
        const val = property.value;
        this.rotate = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Scale: {
        const val = property.value;
        // Rust cannot index struct fields by string at runtime; use a macro to paste the ident.
        // Individual transforms cascade independently of `transform`. Keep them
        // separate so declaration order cannot change their composition or resets.
        this.scale = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const unparsed = property.value;
        const tag2 = propertyIdTag(unparsed.propertyId);
        if (
          tag2 === PropertyIdTag.Transform ||
          tag2 === PropertyIdTag.Translate ||
          tag2 === PropertyIdTag.Rotate ||
          tag2 === PropertyIdTag.Scale
        ) {
          this.flush(dest, context);
          // The matched payload is `Unparsed`, so reconstruct directly.
          const prop: PropertyTableProperty =
            propertyIdTag(unparsed.propertyId) === PropertyIdTag.Transform
              ? { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.getPrefixed(context.targets, Feature.Transform) }
              : { kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) };
          dest.push(prop);
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
    return true;
  }

  finalize(this: Pinned<TransformHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    this.flush(dest, context);
  }

  flush(this: Pinned<TransformHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const transform = this.transform;
    this.transform = null;
    const translate = this.translate;
    this.translate = null;
    const rotate = this.rotate;
    this.rotate = null;
    const scale = this.scale;
    this.scale = null;
    if (transform !== null) {
      const prefix = context.targets.prefixes(transform[1], Feature.Transform);
      dest.push({ kind: PropertyTablePropertyKind.Transform, value: [transform[0], prefix] });
    }
    if (translate !== null) dest.push({ kind: PropertyTablePropertyKind.Translate, value: translate });
    if (rotate !== null) dest.push({ kind: PropertyTablePropertyKind.Rotate, value: rotate });
    if (scale !== null) dest.push({ kind: PropertyTablePropertyKind.Scale, value: scale });
  }
}
