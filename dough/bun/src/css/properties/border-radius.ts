"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import type { Parser, ParserOptions } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "../error.ts";
import { Rect, Size2D, VENDOR_PREFIX_NONE, type VendorPrefix } from "../index.ts";
import { PropertyCategory } from "../logical.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdKind, PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyIdTag } from "./property-table.ts";
import type { Browsers } from "../targets.ts";
import {
  type LengthValue,
  dimensionPercentageParseNonNegative,
  lengthValueClone,
  lengthValueEq,
  lengthValueToCssToCss,
} from "../values/length.ts";
import {
  type DimensionPercentage,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageClone_LengthValue2,
  dimensionPercentageEq_136,
  dimensionPercentageIsCompatible,
  dimensionPercentageToCss,
} from "../values/percentage.ts";

/** A value for the [border-radius](https://www.w3.org/TR/css-backgrounds-3/#border-radius) property. */
export class BorderRadius implements Value {
  unused: u8 = 0;

  constructor(
    /** The x and y radius values for the top left corner. */
    readonly topLeft: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>,
    /** The x and y radius values for the top right corner. */
    readonly topRight: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>,
    /** The x and y radius values for the bottom right corner. */
    readonly bottomRight: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>,
    /** The x and y radius values for the bottom left corner. */
    readonly bottomLeft: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>,
  ) {}

  deepClone(this: Pinned<BorderRadius>): BorderRadius {
    "use inline";
    return new BorderRadius(this.topLeft.deepClone(), this.topRight.deepClone(), this.bottomRight.deepClone(), this.bottomLeft.deepClone());
  }

  eql(this: Pinned<BorderRadius>, other: Pinned<BorderRadius>): boolean {
    return (
      Size2D.eql(this.topLeft, other.topLeft) &&
      Size2D.eql(this.topRight, other.topRight) &&
      Size2D.eql(this.bottomRight, other.bottomRight) &&
      Size2D.eql(this.bottomLeft, other.bottomLeft)
    );
  }

  static parse(input: Pinned<Parser>): BorderRadius {
    const widths = pinned(Rect.parseWith_2(input, dimensionPercentageParseNonNegative, dimensionPercentageClone_LengthValue2));
    // errdefer-style cleanup of `widths` is implicit via Drop on the `?` path.
    // `LengthPercentage` is
    // `Clone`-via-derive (no arena indirection), so per-field `.clone()` is exact.
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectDelim(ch("/"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    const heights = !(result instanceof ThrownParseErrorParserError)
      ? pinned(Rect.parseWith_2(input, dimensionPercentageParseNonNegative, dimensionPercentageClone_LengthValue2))
      : pinned(
          new Rect<DimensionPercentage<LengthValue>>(
            dimensionPercentageClone(widths.top, lengthValueClone),
            dimensionPercentageClone(widths.right, lengthValueClone),
            dimensionPercentageClone(widths.bottom, lengthValueClone),
            dimensionPercentageClone(widths.left, lengthValueClone),
          ),
        );
    return new BorderRadius(
      new Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
        widths.top,
        heights.top,
        OfDimensionPercentageLengthValue,
      ),
      new Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
        widths.right,
        heights.right,
        OfDimensionPercentageLengthValue,
      ),
      new Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
        widths.bottom,
        heights.bottom,
        OfDimensionPercentageLengthValue,
      ),
      new Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
        widths.left,
        heights.left,
        OfDimensionPercentageLengthValue,
      ),
    );
  }

  toCss(this: Pinned<BorderRadius>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // `Rect::<&T>::toCss` would need `&T: ToCss + PartialEq`;
    // inline the 4-side serialization to avoid that bound (logic is identical
    // to `values::rect::Rect.toCss`).
    const wt = this.topLeft.a;
    const wr = this.topRight.a;
    const wb = this.bottomRight.a;
    const wl = this.bottomLeft.a;
    const ht = this.topLeft.b;
    const hr = this.topRight.b;
    const hb = this.bottomRight.b;
    const hl = this.bottomLeft.b;
    const result = writeRect(wt, wr, wb, wl, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!(
      dimensionPercentageEq_136(wt, ht, lengthValueEq) &&
      dimensionPercentageEq_136(wr, hr, lengthValueEq) &&
      dimensionPercentageEq_136(wb, hb, lengthValueEq) &&
      dimensionPercentageEq_136(wl, hl, lengthValueEq)
    )) {
      const delim = dest.delim(ch("/"), true);
      if (delim instanceof ThrownPrintErr) return delim;
      const rect = writeRect(ht, hr, hb, hl, dest);
      if (rect instanceof ThrownPrintErr) return rect;
    }
    return true;
  }

  eqlBorderRadius(this: Pinned<BorderRadius>, other: Pinned<BorderRadius>): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(this: Pinned<BorderRadius>): BorderRadius {
    return this.deepClone();
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderRadius {
    return BorderRadius.parse(input);
  }

  toCssPrinter(this: Pinned<BorderRadius>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function writeRect(
  top: DimensionPercentage<LengthValue>,
  right: DimensionPercentage<LengthValue>,
  bottom: DimensionPercentage<LengthValue>,
  left: DimensionPercentage<LengthValue>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  const result = dimensionPercentageToCss(top, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  if (result instanceof ThrownPrintErr) return result;
  const sameVertical = dimensionPercentageEq_136(top, bottom, lengthValueEq);
  const sameHorizontal = dimensionPercentageEq_136(right, left, lengthValueEq);
  if (sameVertical && sameHorizontal && dimensionPercentageEq_136(top, right, lengthValueEq)) return true;
  const writeStr = dest.writeStr(letters(" "));
  if (writeStr instanceof ThrownPrintErr) return writeStr;
  const css = dimensionPercentageToCss(right, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  if (css instanceof ThrownPrintErr) return css;
  if (sameVertical && sameHorizontal) return true;
  const destWriteStr = dest.writeStr(letters(" "));
  if (destWriteStr instanceof ThrownPrintErr) return destWriteStr;
  const bottomCss = dimensionPercentageToCss(bottom, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  if (bottomCss instanceof ThrownPrintErr) return bottomCss;
  if (sameHorizontal) return true;
  const writeStr2 = dest.writeStr(letters(" "));
  if (writeStr2 instanceof ThrownPrintErr) return writeStr2;
  return dimensionPercentageToCss(left, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
}

export class BorderRadiusHandler implements Value {
  constructor(
    public topLeft: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null,
    public topRight: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null,
    public bottomRight: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null,
    public bottomLeft: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null,
    public startStart: PropertyTableProperty | null,
    public startEnd: PropertyTableProperty | null,
    public endEnd: PropertyTableProperty | null,
    public endStart: PropertyTableProperty | null,
    public category: PropertyCategory,
    public hasAny: boolean,
  ) {}

  static default(): BorderRadiusHandler {
    "use inline";
    return new BorderRadiusHandler(
      /* topLeft */ null,
      /* topRight */ null,
      /* bottomRight */ null,
      /* bottomLeft */ null,
      /* startStart */ null,
      /* startEnd */ null,
      /* endEnd */ null,
      /* endStart */ null,
      PropertyCategory.Physical,
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<BorderRadiusHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    // `Property.deepClone` is still gated; reconstruct the
    // matched variant directly (Size2D<LP> deep-clones via inherent method).
    switch (property.kind) {
      case PropertyTablePropertyKind.BorderTopLeftRadius: {
        const val = property.value[0];
        const vp = property.value[1];
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing = this.topLeft;
        if (existing !== null && !Size2D.eql(existing[0], val) && (existing[1] & vp) !== vp) this.flush(dest, context);
        if (this.topLeft !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val, context.targets.browsers))
          this.flush(dest, context);
        const existing2 = this.topLeft;
        if (existing2 !== null) {
          this.topLeft = [val.deepClone(), this.topLeft![1]];
          this.topLeft = [this.topLeft[0], this.topLeft[1] | vp];
        } else {
          this.topLeft = [val.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        break;
      }
      case PropertyTablePropertyKind.BorderTopRightRadius: {
        const val = property.value[0];
        const vp = property.value[1];
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing = this.topRight;
        if (existing !== null && !Size2D.eql(existing[0], val) && (existing[1] & vp) !== vp) this.flush(dest, context);
        if (this.topRight !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val, context.targets.browsers))
          this.flush(dest, context);
        const existing2 = this.topRight;
        if (existing2 !== null) {
          this.topRight = [val.deepClone(), this.topRight![1]];
          this.topRight = [this.topRight[0], this.topRight[1] | vp];
        } else {
          this.topRight = [val.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        break;
      }
      case PropertyTablePropertyKind.BorderBottomRightRadius: {
        const val = property.value[0];
        const vp = property.value[1];
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing = this.bottomRight;
        if (existing !== null && !Size2D.eql(existing[0], val) && (existing[1] & vp) !== vp) this.flush(dest, context);
        if (this.bottomRight !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val, context.targets.browsers))
          this.flush(dest, context);
        const existing2 = this.bottomRight;
        if (existing2 !== null) {
          this.bottomRight = [val.deepClone(), this.bottomRight![1]];
          this.bottomRight = [this.bottomRight[0], this.bottomRight[1] | vp];
        } else {
          this.bottomRight = [val.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        break;
      }
      case PropertyTablePropertyKind.BorderBottomLeftRadius: {
        const val = property.value[0];
        const vp = property.value[1];
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing = this.bottomLeft;
        if (existing !== null && !Size2D.eql(existing[0], val) && (existing[1] & vp) !== vp) this.flush(dest, context);
        if (this.bottomLeft !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val, context.targets.browsers))
          this.flush(dest, context);
        const existing2 = this.bottomLeft;
        if (existing2 !== null) {
          this.bottomLeft = [val.deepClone(), this.bottomLeft![1]];
          this.bottomLeft = [this.bottomLeft[0], this.bottomLeft[1] | vp];
        } else {
          this.bottomLeft = [val.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        break;
      }
      case PropertyTablePropertyKind.BorderStartStartRadius: {
        const r = property.value;
        if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
        this.startStart = { kind: PropertyTablePropertyKind.BorderStartStartRadius, value: r.deepClone() } as PropertyTableProperty | null;
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderStartEndRadius: {
        const r = property.value;
        if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
        this.startEnd = { kind: PropertyTablePropertyKind.BorderStartEndRadius, value: r.deepClone() } as PropertyTableProperty | null;
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderEndEndRadius: {
        const r = property.value;
        if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
        this.endEnd = { kind: PropertyTablePropertyKind.BorderEndEndRadius, value: r.deepClone() } as PropertyTableProperty | null;
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderEndStartRadius: {
        const r = property.value;
        if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
        this.endStart = { kind: PropertyTablePropertyKind.BorderEndStartRadius, value: r.deepClone() } as PropertyTableProperty | null;
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderRadius: {
        const val = property.value[0];
        const vp = property.value[1];
        this.startStart = null as PropertyTableProperty | null;
        this.startEnd = null as PropertyTableProperty | null;
        this.endEnd = null as PropertyTableProperty | null;
        this.endStart = null as PropertyTableProperty | null;
        const existing = this.topLeft;
        if (existing !== null && !Size2D.eql(existing[0], val.topLeft) && (existing[1] & vp) !== vp) this.flush(dest, context);
        if (this.topLeft !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val.topLeft, context.targets.browsers))
          this.flush(dest, context);
        const existing2 = this.topRight;
        if (existing2 !== null && !Size2D.eql(existing2[0], val.topRight) && (existing2[1] & vp) !== vp) this.flush(dest, context);
        if (this.topRight !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val.topRight, context.targets.browsers))
          this.flush(dest, context);
        const existing3 = this.bottomRight;
        if (existing3 !== null && !Size2D.eql(existing3[0], val.bottomRight) && (existing3[1] & vp) !== vp) this.flush(dest, context);
        if (
          this.bottomRight !== null &&
          context.targets.browsers !== null &&
          !size2dLpIsCompatible(val.bottomRight, context.targets.browsers)
        )
          this.flush(dest, context);
        const existing4 = this.bottomLeft;
        if (existing4 !== null && !Size2D.eql(existing4[0], val.bottomLeft) && (existing4[1] & vp) !== vp) this.flush(dest, context);
        if (
          this.bottomLeft !== null &&
          context.targets.browsers !== null &&
          !size2dLpIsCompatible(val.bottomLeft, context.targets.browsers)
        )
          this.flush(dest, context);
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing5 = this.topLeft;
        if (existing5 !== null && !Size2D.eql(existing5[0], val.topLeft) && (existing5[1] & vp) !== vp) this.flush(dest, context);
        if (this.topLeft !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val.topLeft, context.targets.browsers))
          this.flush(dest, context);
        const existing6 = this.topLeft;
        if (existing6 !== null) {
          this.topLeft = [val.topLeft.deepClone(), this.topLeft![1]];
          this.topLeft = [this.topLeft[0], this.topLeft[1] | vp];
        } else {
          this.topLeft = [val.topLeft.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing7 = this.topRight;
        if (existing7 !== null && !Size2D.eql(existing7[0], val.topRight) && (existing7[1] & vp) !== vp) this.flush(dest, context);
        if (this.topRight !== null && context.targets.browsers !== null && !size2dLpIsCompatible(val.topRight, context.targets.browsers))
          this.flush(dest, context);
        const existing8 = this.topRight;
        if (existing8 !== null) {
          this.topRight = [val.topRight.deepClone(), this.topRight![1]];
          this.topRight = [this.topRight[0], this.topRight[1] | vp];
        } else {
          this.topRight = [val.topRight.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing9 = this.bottomRight;
        if (existing9 !== null && !Size2D.eql(existing9[0], val.bottomRight) && (existing9[1] & vp) !== vp) this.flush(dest, context);
        if (
          this.bottomRight !== null &&
          context.targets.browsers !== null &&
          !size2dLpIsCompatible(val.bottomRight, context.targets.browsers)
        )
          this.flush(dest, context);
        const existing10 = this.bottomRight;
        if (existing10 !== null) {
          this.bottomRight = [val.bottomRight.deepClone(), this.bottomRight![1]];
          this.bottomRight = [this.bottomRight[0], this.bottomRight[1] | vp];
        } else {
          this.bottomRight = [val.bottomRight.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        if (this.category !== PropertyCategory.Physical) this.flush(dest, context);
        const existing11 = this.bottomLeft;
        if (existing11 !== null && !Size2D.eql(existing11[0], val.bottomLeft) && (existing11[1] & vp) !== vp) this.flush(dest, context);
        if (
          this.bottomLeft !== null &&
          context.targets.browsers !== null &&
          !size2dLpIsCompatible(val.bottomLeft, context.targets.browsers)
        )
          this.flush(dest, context);
        const existing12 = this.bottomLeft;
        if (existing12 !== null) {
          this.bottomLeft = [val.bottomLeft.deepClone(), this.bottomLeft![1]];
          this.bottomLeft = [this.bottomLeft[0], this.bottomLeft[1] | vp];
        } else {
          this.bottomLeft = [val.bottomLeft.deepClone(), vp];
          this.hasAny = true;
        }
        this.category = PropertyCategory.Physical;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const unparsed = property.value;
        if (isBorderRadiusProperty(propertyIdTag(unparsed.propertyId))) {
          // Even if we weren't able to parse the value (e.g. due to var() references),
          // we can still add vendor prefixes to the property itself.
          switch (propertyIdTag(unparsed.propertyId)) {
            case PropertyIdTag.BorderStartStartRadius:
              if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
              this.startStart = {
                kind: PropertyTablePropertyKind.Unparsed,
                value: pinned(unparsed.deepClone()),
              } as PropertyTableProperty | null;
              this.category = PropertyCategory.Logical;
              this.hasAny = true;
              break;
            case PropertyIdTag.BorderStartEndRadius:
              if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
              this.startEnd = {
                kind: PropertyTablePropertyKind.Unparsed,
                value: pinned(unparsed.deepClone()),
              } as PropertyTableProperty | null;
              this.category = PropertyCategory.Logical;
              this.hasAny = true;
              break;
            case PropertyIdTag.BorderEndEndRadius:
              if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
              this.endEnd = {
                kind: PropertyTablePropertyKind.Unparsed,
                value: pinned(unparsed.deepClone()),
              } as PropertyTableProperty | null;
              this.category = PropertyCategory.Logical;
              this.hasAny = true;
              break;
            case PropertyIdTag.BorderEndStartRadius:
              if (this.category !== PropertyCategory.Logical) this.flush(dest, context);
              this.endStart = {
                kind: PropertyTablePropertyKind.Unparsed,
                value: pinned(unparsed.deepClone()),
              } as PropertyTableProperty | null;
              this.category = PropertyCategory.Logical;
              this.hasAny = true;
              break;
            default:
              this.flush(dest, context);
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.getPrefixed(context.targets, CssPrefixesFeature.BorderRadius),
              });
          }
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

  finalize(this: Pinned<BorderRadiusHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    this.flush(dest, context);
  }

  flush(this: Pinned<BorderRadiusHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const old = this.topLeft;
    this.topLeft = null;
    let topLeft = old;
    const oldTopRight = this.topRight;
    this.topRight = null;
    let topRight = oldTopRight;
    const oldBottomRight = this.bottomRight;
    this.bottomRight = null;
    let bottomRight: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null =
      oldBottomRight;
    const oldBottomLeft = this.bottomLeft;
    this.bottomLeft = null;
    let bottomLeft: [Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>, VendorPrefix] | null =
      oldBottomLeft;
    const startStart = this.startStart;
    this.startStart = null;
    const startEnd = this.startEnd;
    this.startEnd = null;
    const endEnd = this.endEnd;
    this.endEnd = null;
    const endStart = this.endStart;
    this.endStart = null;
    const tl = topLeft;
    const tr = topRight;
    const br = bottomRight;
    const bl = bottomLeft;
    if (tl !== null && tr !== null && br !== null && bl !== null) {
      const intersection = topLeft![1] & topRight![1] & bottomRight![1] & bottomLeft![1];
      if (intersection !== 0) {
        const prefix = context.targets.prefixes(intersection, CssPrefixesFeature.BorderRadius);
        dest.push({
          kind: PropertyTablePropertyKind.BorderRadius,
          value: [
            pinned(
              new BorderRadius(topLeft![0].deepClone(), topRight![0].deepClone(), bottomRight![0].deepClone(), bottomLeft![0].deepClone()),
            ),
            prefix,
          ],
        });
        topLeft = [topLeft![0], topLeft![1] & (~intersection & 255)];
        topRight = [topRight![0], topRight![1] & (~intersection & 255)];
        bottomRight = [bottomRight![0], bottomRight![1] & (~intersection & 255)];
        bottomLeft = [bottomLeft![0], bottomLeft![1] & (~intersection & 255)];
      }
    }
    const logicalSupported = !context.shouldCompileLogical(CssCompatFeature.LogicalBorderRadius);
    if (topLeft !== null && topLeft[1] !== 0) {
      const prefix = context.targets.prefixes(topLeft[1], CssPrefixesFeature.BorderRadius);
      dest.push({ kind: PropertyTablePropertyKind.BorderTopLeftRadius, value: [topLeft[0], prefix] });
    }
    if (topRight !== null && topRight[1] !== 0) {
      const prefix = context.targets.prefixes(topRight[1], CssPrefixesFeature.BorderRadius);
      dest.push({ kind: PropertyTablePropertyKind.BorderTopRightRadius, value: [topRight[0], prefix] });
    }
    if (bottomRight !== null && bottomRight[1] !== 0) {
      const prefix = context.targets.prefixes(bottomRight[1], CssPrefixesFeature.BorderRadius);
      dest.push({ kind: PropertyTablePropertyKind.BorderBottomRightRadius, value: [bottomRight[0], prefix] });
    }
    if (bottomLeft !== null && bottomLeft[1] !== 0) {
      const prefix = context.targets.prefixes(bottomLeft[1], CssPrefixesFeature.BorderRadius);
      dest.push({ kind: PropertyTablePropertyKind.BorderBottomLeftRadius, value: [bottomLeft[0], prefix] });
    }
    if (startStart !== null) {
      if (logicalSupported) {
        dest.push(startStart);
      } else {
        const prefix = context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.BorderRadius);
        const property = startStart;
        matched: {
          let radius: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
          switch (property.kind) {
            case PropertyTablePropertyKind.BorderStartStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderStartEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.Unparsed: {
              const unparsed = property.value;
              context.addLogicalRule(
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopLeftRadius, value: prefix }),
                },
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopRightRadius, value: prefix }),
                },
              );
              break matched;
            }
            default:
              break matched;
          }
          context.addLogicalRule(
            { kind: PropertyTablePropertyKind.BorderTopLeftRadius, value: [radius.deepClone(), prefix] },
            { kind: PropertyTablePropertyKind.BorderTopRightRadius, value: [radius, prefix] },
          );
        }
      }
    }
    if (startEnd !== null) {
      if (logicalSupported) {
        dest.push(startEnd);
      } else {
        const prefix = context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.BorderRadius);
        const property = startEnd;
        matched: {
          let radius: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
          switch (property.kind) {
            case PropertyTablePropertyKind.BorderStartStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderStartEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.Unparsed: {
              const unparsed = property.value;
              context.addLogicalRule(
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopRightRadius, value: prefix }),
                },
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopLeftRadius, value: prefix }),
                },
              );
              break matched;
            }
            default:
              break matched;
          }
          context.addLogicalRule(
            { kind: PropertyTablePropertyKind.BorderTopRightRadius, value: [radius.deepClone(), prefix] },
            { kind: PropertyTablePropertyKind.BorderTopLeftRadius, value: [radius, prefix] },
          );
        }
      }
    }
    if (endEnd !== null) {
      if (logicalSupported) {
        dest.push(endEnd);
      } else {
        const prefix = context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.BorderRadius);
        const property = endEnd;
        matched: {
          let radius: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
          switch (property.kind) {
            case PropertyTablePropertyKind.BorderStartStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderStartEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndEndRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.BorderEndStartRadius:
              radius = property.value;
              break;
            case PropertyTablePropertyKind.Unparsed: {
              const unparsed = property.value;
              context.addLogicalRule(
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomRightRadius, value: prefix }),
                },
                {
                  kind: PropertyTablePropertyKind.Unparsed,
                  value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomLeftRadius, value: prefix }),
                },
              );
              break matched;
            }
            default:
              break matched;
          }
          context.addLogicalRule(
            { kind: PropertyTablePropertyKind.BorderBottomRightRadius, value: [radius.deepClone(), prefix] },
            { kind: PropertyTablePropertyKind.BorderBottomLeftRadius, value: [radius, prefix] },
          );
        }
      }
    }
    if (endStart !== null) {
      if (logicalSupported) {
        dest.push(endStart);
      } else {
        const prefix = context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.BorderRadius);
        const property = endStart;
        let radius: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>;
        switch (property.kind) {
          case PropertyTablePropertyKind.BorderStartStartRadius:
            radius = property.value;
            break;
          case PropertyTablePropertyKind.BorderStartEndRadius:
            radius = property.value;
            break;
          case PropertyTablePropertyKind.BorderEndEndRadius:
            radius = property.value;
            break;
          case PropertyTablePropertyKind.BorderEndStartRadius:
            radius = property.value;
            break;
          case PropertyTablePropertyKind.Unparsed: {
            const unparsed = property.value;
            context.addLogicalRule(
              {
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomLeftRadius, value: prefix }),
              },
              {
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomRightRadius, value: prefix }),
              },
            );
            return;
          }
          default:
            return;
        }
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.BorderBottomLeftRadius, value: [radius.deepClone(), prefix] },
          { kind: PropertyTablePropertyKind.BorderBottomRightRadius, value: [radius, prefix] },
        );
      }
    }
  }
}

function size2dLpIsCompatible(
  val: Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>,
  browsers: Browsers,
): boolean {
  "use inline";
  return dimensionPercentageIsCompatible(val.a, browsers) && dimensionPercentageIsCompatible(val.b, browsers);
}

function isBorderRadiusProperty(propertyId: PropertyIdTag): boolean {
  if (isLogicalBorderRadiusProperty(propertyId)) return true;
  switch (propertyId) {
    case PropertyIdTag.BorderTopLeftRadius:
    case PropertyIdTag.BorderTopRightRadius:
    case PropertyIdTag.BorderBottomRightRadius:
    case PropertyIdTag.BorderBottomLeftRadius:
    case PropertyIdTag.BorderRadius:
      return true;
    default:
      return false;
  }
}

function isLogicalBorderRadiusProperty(propertyId: PropertyIdTag): boolean {
  "use inline";
  if (
    propertyId === PropertyIdTag.BorderStartStartRadius ||
    propertyId === PropertyIdTag.BorderStartEndRadius ||
    propertyId === PropertyIdTag.BorderEndEndRadius ||
    propertyId === PropertyIdTag.BorderEndStartRadius
  )
    return true;
  return false;
}
