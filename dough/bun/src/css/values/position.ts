"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { EnumPropertyParse, type Parser, toCss2 } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { type LengthValue, lengthValueClone, lengthValueEq, lengthValueToCssToCss, lengthValueZeroIsZero } from "./length.ts";
import {
  type DimensionPercentage,
  DimensionPercentageKind,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsZero,
  dimensionPercentageParse,
  dimensionPercentageToCss,
  dimensionPercentageZero,
} from "./percentage.ts";

export const enum HorizontalPositionKeyword {
  /** The `left` keyword. */
  Left,
  /** The `right` keyword. */
  Right,
}

export const enum VerticalPositionKeyword {
  /** The `top` keyword. */
  Top,
  /** The `bottom` keyword. */
  Bottom,
}

export function clonePositionComponent<U>(positionComponent: PositionComponent<U>): PositionComponent<U> {
  switch (positionComponent.kind) {
    case PositionComponentKind.Center:
      return { kind: PositionComponentKind.Center };
    case PositionComponentKind.Length:
      return {
        kind: PositionComponentKind.Length,
        value: dimensionPercentageClone<LengthValue>(positionComponent.value, lengthValueClone),
      };
    case PositionComponentKind.Side:
      return { kind: PositionComponentKind.Side, value: positionComponent.value.clone() };
  }
}

export function equalsPositionComponent<U>(positionComponent: PositionComponent<U>, positionComponent2: PositionComponent<U>): boolean {
  switch (positionComponent.kind) {
    case PositionComponentKind.Center:
      return positionComponent2.kind === PositionComponentKind.Center;
    case PositionComponentKind.Length:
      return (
        positionComponent2.kind === PositionComponentKind.Length &&
        dimensionPercentageEq_136(positionComponent.value, positionComponent2.value, lengthValueEq)
      );
    case PositionComponentKind.Side:
      return positionComponent2.kind === PositionComponentKind.Side && positionComponent.value.equals(positionComponent2.value);
  }
}

/**
 * A CSS `<position>` value,
 * as used in the `background-position` property, gradients, masks, etc.
 */
export class Position implements Value {
  constructor(
    /** The x-position. */
    readonly x: PositionComponent<HorizontalPositionKeyword>,
    /** The y-position. */
    readonly y: PositionComponent<VerticalPositionKeyword>,
  ) {}

  clone(): Position {
    return new Position(clonePositionComponent<HorizontalPositionKeyword>(this.x), clonePositionComponent<VerticalPositionKeyword>(this.y));
  }

  equals(position: Position): boolean {
    return (
      equalsPositionComponent<HorizontalPositionKeyword>(this.x, position.x) &&
      equalsPositionComponent<VerticalPositionKeyword>(this.y, position.y)
    );
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const { x, y: x2 } = this;
    if (x.kind === PositionComponentKind.Side && x2.kind === PositionComponentKind.Length) {
      const xs = x.value;
      const yl = x2.value;
      if (xs.offset !== null && xs.side !== HorizontalPositionKeyword.Left) {
        const result = positionComponentToCss<HorizontalPositionKeyword>(this.x, dest, horizontalPositionKeywordToCssToCss);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" top ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          yl,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
      }
    }
    const x3 = this.x;
    if (x3.kind === PositionComponentKind.Side) {
      const xs = x3.value;
      if (xs.offset !== null && xs.side !== HorizontalPositionKeyword.Left && positionComponentIsCenter<VerticalPositionKeyword>(this.y)) {
        // If there is a side keyword with an offset, "center" must be a keyword not a percentage.
        const result = positionComponentToCss<HorizontalPositionKeyword>(this.x, dest, horizontalPositionKeywordToCssToCss);
        if (result instanceof ThrownPrintErr) return result;
        return dest.writeStrString(" center");
      }
    }
    const x4 = this.x;
    const y = this.y;
    if (x4.kind === PositionComponentKind.Length && y.kind === PositionComponentKind.Side) {
      const xl = x4.value;
      const ys = y.value;
      if (ys.offset !== null && ys.side !== VerticalPositionKeyword.Top) {
        const result = dest.writeStrString("left ");
        if (result instanceof ThrownPrintErr) return result;
        const css = dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          xl,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
        if (css instanceof ThrownPrintErr) return css;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        return positionComponentToCss<VerticalPositionKeyword>(this.y, dest, verticalPositionKeywordToCssToCss);
      }
    }
    if (positionComponentIsCenter<HorizontalPositionKeyword>(this.x) && positionComponentIsCenter<VerticalPositionKeyword>(this.y)) {
      // `center center` => 50%
      return positionComponentToCss<HorizontalPositionKeyword>(this.x, dest, horizontalPositionKeywordToCssToCss);
    }
    const x5 = this.x;
    if (x5.kind === PositionComponentKind.Length) {
      const xl = x5.value;
      if (positionComponentIsCenter<VerticalPositionKeyword>(this.y)) {
        // `center` is assumed if omitted.
        return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          xl,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
      }
    }
    const x6 = this.x;
    if (x6.kind === PositionComponentKind.Side && x6.value.side === HorizontalPositionKeyword.Left && x6.value.offset !== null) {
      const xl = x6.value.offset;
      if (positionComponentIsCenter<VerticalPositionKeyword>(this.y)) {
        // `left 10px center` => `10px`
        return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          xl,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
      }
    }
    const x7 = this.x;
    if (x7.kind === PositionComponentKind.Side) {
      const xs = x7.value;
      if (xs.offset === null && positionComponentIsCenter<VerticalPositionKeyword>(this.y)) {
        const p = horizontalPositionKeywordIntoLengthPercentage(xs.side);
        return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          p,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
      }
    }
    const y2 = this.y;
    if (y2.kind === PositionComponentKind.Side) {
      if (y2.value.offset === null && positionComponentIsCenter<HorizontalPositionKeyword>(this.x)) {
        return positionComponentToCss<VerticalPositionKeyword>(this.y, dest, verticalPositionKeywordToCssToCss);
      }
    }
    const x8 = this.x;
    const y3 = this.y;
    if (
      x8.kind === PositionComponentKind.Center &&
      y3.kind === PositionComponentKind.Side &&
      y3.value.side === VerticalPositionKeyword.Bottom &&
      y3.value.offset !== null
    ) {
      // `center bottom 10px` must keep the keyword: `50% bottom 10px` is not valid.
      const result = dest.writeStrString("center ");
      if (result instanceof ThrownPrintErr) return result;
      return positionComponentToCss<VerticalPositionKeyword>(this.y, dest, verticalPositionKeywordToCssToCss);
    }
    const x9 = this.x;
    const y4 = this.y as PositionComponent<VerticalPositionKeyword>;
    if (x9.kind === PositionComponentKind.Side && y4.kind === PositionComponentKind.Side) {
      const xs = x9.value;
      const ys = y4.value;
      if (xs.offset === null && ys.offset === null) {
        const lengthPercentage = horizontalPositionKeywordIntoLengthPercentage(xs.side);
        const percentage = verticalPositionKeywordIntoLengthPercentage(ys.side);
        const result = dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          lengthPercentage,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
          percentage,
          dest,
          OfDimensionPercentageLengthValue,
          lengthValueToCssToCss,
        );
      }
    }
    const zero = dimensionPercentageZero();
    const fifty: DimensionPercentage<LengthValue> = {
      kind: DimensionPercentageKind.Percentage,
      value: Math.fround(0.5),
    };
    let xLen: DimensionPercentage<LengthValue> | null;
    {
      const x = this.x;
      switch (x.kind) {
        case PositionComponentKind.Side: {
          const side = x.value;
          if (side.side === HorizontalPositionKeyword.Left) {
            const offset = side.offset;
            if (offset !== null) {
              if (dimensionPercentageIsZero<LengthValue>(offset, lengthValueZeroIsZero)) {
                xLen = zero;
                break;
              }
              xLen = offset;
              break;
            }
            xLen = zero;
            break;
          }
          xLen = null;
          break;
        }
        case PositionComponentKind.Length: {
          const len = x.value;
          if (dimensionPercentageIsZero<LengthValue>(len, lengthValueZeroIsZero)) {
            xLen = zero;
            break;
          }
          xLen = len;
          break;
        }
        case PositionComponentKind.Center:
          xLen = fifty;
          break;
        default:
          xLen = null;
      }
    }
    let yLen: DimensionPercentage<LengthValue> | null;
    {
      const y = this.y;
      switch (y.kind) {
        case PositionComponentKind.Side: {
          const side = y.value;
          if (side.side === VerticalPositionKeyword.Top) {
            const offset = side.offset;
            if (offset !== null) {
              if (dimensionPercentageIsZero<LengthValue>(offset, lengthValueZeroIsZero)) {
                yLen = zero;
                break;
              }
              yLen = offset;
              break;
            }
            yLen = zero;
            break;
          }
          yLen = null;
          break;
        }
        case PositionComponentKind.Length: {
          const len = y.value;
          if (dimensionPercentageIsZero<LengthValue>(len, lengthValueZeroIsZero)) {
            yLen = zero;
            break;
          }
          yLen = len;
          break;
        }
        case PositionComponentKind.Center:
          yLen = fifty;
          break;
        default:
          yLen = null;
      }
    }
    if (xLen !== null && yLen !== null) {
      const result = dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
        xLen,
        dest,
        OfDimensionPercentageLengthValue,
        lengthValueToCssToCss,
      );
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
        yLen,
        dest,
        OfDimensionPercentageLengthValue,
        lengthValueToCssToCss,
      );
    }
    const result = positionComponentToCss<HorizontalPositionKeyword>(this.x, dest, horizontalPositionKeywordToCssToCss);
    if (result instanceof ThrownPrintErr) return result;
    const writeStrString = dest.writeStrString(" ");
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    return positionComponentToCss<VerticalPositionKeyword>(this.y, dest, verticalPositionKeywordToCssToCss);
  }

  /** Returns whether both the x and y positions are centered. */
  isCenter(): boolean {
    "use inline";
    return positionComponentIsCenter<HorizontalPositionKeyword>(this.x) && positionComponentIsCenter<VerticalPositionKeyword>(this.y);
  }

  static center(): Position {
    return new Position({ kind: PositionComponentKind.Center }, { kind: PositionComponentKind.Center });
  }

  isZero(): boolean {
    return positionComponentIsZero<HorizontalPositionKeyword>(this.x) && positionComponentIsZero<VerticalPositionKeyword>(this.y);
  }

  static default(): Position {
    "use inline";
    return new Position(
      { kind: PositionComponentKind.Length, value: { kind: DimensionPercentageKind.Percentage, value: Math.fround(0) } },
      { kind: PositionComponentKind.Length, value: { kind: DimensionPercentageKind.Percentage, value: Math.fround(0) } },
    );
  }

  deepClone(): Position {
    return this.clone();
  }

  eql(other: Position): boolean {
    return this.equals(other);
  }
}

export function positionParse(input: Pinned<Parser>): Position {
  // Try parsing a horizontal position first
  const result = caught(
    () => input.tryParse<PositionComponent<HorizontalPositionKeyword>>(positionComponentParse_HorizontalPositionKeyword2),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) {
    const horizontalPos = result as PositionComponent<HorizontalPositionKeyword>;
    switch (horizontalPos.kind) {
      case PositionComponentKind.Center: {
        // Try parsing a vertical position next
        const result = caught(
          () => input.tryParse<PositionComponent<VerticalPositionKeyword>>(positionComponentParse_VerticalPositionKeyword2),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          return new Position({ kind: PositionComponentKind.Center }, result as PositionComponent<VerticalPositionKeyword>);
        }
        // If it didn't work, assume the first actually represents a y position,
        // and the next is an x position. e.g. `center left` rather than `left center`.
        const positionComponent: PositionComponent<HorizontalPositionKeyword> = {
          kind: PositionComponentKind.Center,
        };
        let positionComponent2: PositionComponent<HorizontalPositionKeyword>;
        try {
          positionComponent2 = input.tryParse<PositionComponent<HorizontalPositionKeyword>>(
            positionComponentParse_HorizontalPositionKeyword2,
          );
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          positionComponent2 = positionComponent;
        }
        const positionComponent4: PositionComponent<VerticalPositionKeyword> = {
          kind: PositionComponentKind.Center,
        };
        return new Position(positionComponent2, positionComponent4);
      }
      case PositionComponentKind.Length: {
        const x = horizontalPos.value;
        // If we got a length as the first component, then the second must
        // be a keyword or length (not a side offset).
        const result = caught(
          () => input.tryParse<VerticalPositionKeyword>(verticalPositionKeywordParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          const yKeyword = result as VerticalPositionKeyword;
          const positionComponent: PositionComponent<VerticalPositionKeyword> = {
            kind: PositionComponentKind.Side,
            value: new PositionComponentSide<VerticalPositionKeyword>(yKeyword, null),
          };
          return new Position({ kind: PositionComponentKind.Length, value: x }, positionComponent);
        }
        const result2 = caught(
          () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
          ThrownParseErrorParserError,
        );
        if (!(result2 instanceof ThrownParseErrorParserError)) {
          const yLp = result2 as DimensionPercentage<LengthValue>;
          const positionComponent: PositionComponent<VerticalPositionKeyword> = {
            kind: PositionComponentKind.Length,
            value: yLp,
          };
          return new Position({ kind: PositionComponentKind.Length, value: x }, positionComponent);
        }
        const positionComponent: PositionComponent<VerticalPositionKeyword> = {
          kind: PositionComponentKind.Center,
        };
        let result3: true | ThrownParseErrorParserError;
        try {
          input.tryParseAParserVoid(i => {
            i.expectIdentMatching(letters("center"));
          });
          result3 = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          result3 = e;
        }
        return new Position({ kind: PositionComponentKind.Length, value: x }, positionComponent);
      }
      case PositionComponentKind.Side: {
        const side = horizontalPos.value;
        const { side: xKeyword, offset: lp } = side;
        // If we got a horizontal side keyword (and optional offset), expect another for the vertical side.
        // e.g. `left center` or `left 20px center`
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
        if (!(result instanceof ThrownParseErrorParserError)) {
          const positionComponent: PositionComponent<HorizontalPositionKeyword> = {
            kind: PositionComponentKind.Side,
            value: new PositionComponentSide<HorizontalPositionKeyword>(xKeyword, lp),
          };
          const positionComponent2: PositionComponent<VerticalPositionKeyword> = {
            kind: PositionComponentKind.Center,
          };
          return new Position(positionComponent, positionComponent2);
        }
        // e.g. `left top`, `left top 20px`, `left 20px top`, or `left 20px top 20px`
        const result2 = caught(() => input.tryParse<VerticalPositionKeyword>(verticalPositionKeywordParse), ThrownParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) {
          const yKeyword = result2 as VerticalPositionKeyword;
          let dimensionPercentage: DimensionPercentage<LengthValue> | null;
          try {
            dimensionPercentage = input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse);
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            spareParseErrorParserError(e);
            dimensionPercentage = null;
          }
          const yLp = dimensionPercentage;
          const positionComponent: PositionComponent<HorizontalPositionKeyword> = {
            kind: PositionComponentKind.Side,
            value: new PositionComponentSide<HorizontalPositionKeyword>(xKeyword, lp),
          };
          const positionComponent2: PositionComponent<VerticalPositionKeyword> = {
            kind: PositionComponentKind.Side,
            value: new PositionComponentSide<VerticalPositionKeyword>(yKeyword, yLp),
          };
          return new Position(positionComponent, positionComponent2);
        }
        // If we didn't get a vertical side keyword (e.g. `left 20px`), then apply the offset to the vertical side.
        const positionComponent: PositionComponent<HorizontalPositionKeyword> = {
          kind: PositionComponentKind.Side,
          value: new PositionComponentSide<HorizontalPositionKeyword>(xKeyword, null),
        };
        const positionComponent2: PositionComponent<VerticalPositionKeyword> =
          lp !== null ? { kind: PositionComponentKind.Length, value: lp } : { kind: PositionComponentKind.Center };
        return new Position(positionComponent, positionComponent2);
      }
    }
  }
  // If the horizontal position didn't parse, then it must be out of order. Try vertical position keyword.
  const yKeyword = verticalPositionKeywordParse(input);
  let lpAndXPos: [DimensionPercentage<LengthValue> | null, PositionComponent<HorizontalPositionKeyword>] | ThrownParseErrorParserError;
  try {
    lpAndXPos = input.tryParse<[DimensionPercentage<LengthValue> | null, PositionComponent<HorizontalPositionKeyword>]>(i => {
      let dimensionPercentage: DimensionPercentage<LengthValue> | null;
      try {
        dimensionPercentage = i.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse);
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        dimensionPercentage = null;
      }
      const yLp = dimensionPercentage;
      const result = caught(() => i.tryParse<HorizontalPositionKeyword>(horizontalPositionKeywordParse), ThrownParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        const xKeyword = result as HorizontalPositionKeyword;
        let dimensionPercentage: DimensionPercentage<LengthValue> | null;
        try {
          dimensionPercentage = i.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse);
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          dimensionPercentage = null;
        }
        const xPos: PositionComponent<HorizontalPositionKeyword> = {
          kind: PositionComponentKind.Side,
          value: new PositionComponentSide<HorizontalPositionKeyword>(xKeyword, dimensionPercentage),
        };
        return [yLp, xPos];
      }
      i.expectIdentMatching(letters("center"));
      const xPos: PositionComponent<HorizontalPositionKeyword> = {
        kind: PositionComponentKind.Center,
      };
      return [yLp, xPos];
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    lpAndXPos = e;
  }
  if (!(lpAndXPos instanceof ThrownParseErrorParserError)) {
    const [yLp, x] = lpAndXPos as [DimensionPercentage<LengthValue> | null, PositionComponent<HorizontalPositionKeyword>];
    const positionComponent: PositionComponent<VerticalPositionKeyword> = {
      kind: PositionComponentKind.Side,
      value: new PositionComponentSide<VerticalPositionKeyword>(yKeyword, yLp),
    };
    return new Position(x, positionComponent);
  }
  const positionComponent: PositionComponent<HorizontalPositionKeyword> = {
    kind: PositionComponentKind.Center,
  };
  const positionComponent2: PositionComponent<VerticalPositionKeyword> = {
    kind: PositionComponentKind.Side,
    value: new PositionComponentSide<VerticalPositionKeyword>(yKeyword, null),
  };
  return new Position(positionComponent, positionComponent2);
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords47GetAsciiCaseInsensitive(key: Bytes): HorizontalPositionKeyword | null {
  if (isTextInAnyCase(key, "left")) return HorizontalPositionKeyword.Left;
  if (isTextInAnyCase(key, "right")) return HorizontalPositionKeyword.Right;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords48GetAsciiCaseInsensitive(key: Bytes): VerticalPositionKeyword | null {
  if (isTextInAnyCase(key, "top")) return VerticalPositionKeyword.Top;
  if (isTextInAnyCase(key, "bottom")) return VerticalPositionKeyword.Bottom;
  return null;
}

/** A side keyword with an optional offset. */
class PositionComponentSide<S> implements Value {
  constructor(
    /** A side keyword. */
    readonly side: S,
    /** Offset from the side. */
    readonly offset: DimensionPercentage<LengthValue> | null,
  ) {}

  clone(): PositionComponentSide<S> {
    const offset = this.offset;
    return new PositionComponentSide<S>(this.side, offset !== null ? dimensionPercentageClone(offset, lengthValueClone) : null);
  }

  equals(positionComponentSide: PositionComponentSide<S>): boolean {
    return (
      this.side === positionComponentSide.side &&
      (this.offset === null || positionComponentSide.offset === null
        ? this.offset === null && positionComponentSide.offset === null
        : dimensionPercentageEq_136<LengthValue>(this.offset, positionComponentSide.offset, lengthValueEq))
    );
  }
}

/** A component of a CSS `<position>` value (horizontal or vertical). */
export const enum PositionComponentKind {
  /** The `center` keyword. */
  Center,
  /** A length or percentage from the top-left corner of the box. */
  Length,
  /** A side keyword with an optional offset. */
  Side,
}
export type PositionComponent<S> =
  | { readonly kind: PositionComponentKind.Center }
  | { readonly kind: PositionComponentKind.Length; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: PositionComponentKind.Side; readonly value: PositionComponentSide<S> };

function positionComponentIsZero<S>(self: PositionComponent<S>): boolean {
  "use inline";
  if (self.kind === PositionComponentKind.Length) {
    if (dimensionPercentageIsZero(self.value, lengthValueZeroIsZero)) return true;
  }
  return false;
}

export function positionComponentParse<S>(input: Pinned<Parser>, parse: (input: Pinned<Parser>) => S): PositionComponent<S> {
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
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: PositionComponentKind.Center };
  const lp = caught(
    () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(lp instanceof ThrownParseErrorParserError)) return { kind: PositionComponentKind.Length, value: lp };
  const side = parse(input);
  let offset: DimensionPercentage<LengthValue> | null;
  try {
    offset = input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    offset = null;
  }
  return { kind: PositionComponentKind.Side, value: new PositionComponentSide<S>(side, offset) };
}

export function positionComponentToCss<S>(
  self: PositionComponent<S>,
  dest: Pinned<Printer>,
  toCss: (horizontalPositionKeyword: S, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  switch (self.kind) {
    case PositionComponentKind.Center:
      if (dest.minify) return dest.writeStrString("50%");
      return dest.writeStrString("center");
    case PositionComponentKind.Length:
      return dimensionPercentageToCss(self.value, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
    case PositionComponentKind.Side: {
      const s = self.value;
      const result = toCss(s.side, dest);
      if (result instanceof ThrownPrintErr) return result;
      const lp = s.offset;
      if (lp !== null) {
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const css = dimensionPercentageToCss(lp, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
  }
}

function positionComponentIsCenter<S>(self: PositionComponent<S>): boolean {
  if (self.kind === PositionComponentKind.Center) return true;
  if (self.kind === PositionComponentKind.Length) {
    const l = self.value;
    if (l.kind === DimensionPercentageKind.Percentage) return l.value === Math.fround(0.5);
  }
  return false;
}

function horizontalPositionKeywordFromAsciiCaseInsensitive(ident: Bytes): HorizontalPositionKeyword | null {
  return keywords47GetAsciiCaseInsensitive(ident);
}

export function horizontalPositionKeywordParse(input: Pinned<Parser>): HorizontalPositionKeyword {
  return EnumPropertyParse<HorizontalPositionKeyword>(input, horizontalPositionKeywordFromAsciiCaseInsensitive);
}

export function horizontalPositionKeywordParseParse(input: Pinned<Parser>): HorizontalPositionKeyword {
  return EnumPropertyParse<HorizontalPositionKeyword>(input, horizontalPositionKeywordFromAsciiCaseInsensitive);
}

export function horizontalPositionKeywordToCss(self: HorizontalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromHorizontalPositionKeyword);
}

export function horizontalPositionKeywordToCssToCss(self: HorizontalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromHorizontalPositionKeyword);
}

function strFromHorizontalPositionKeyword(v: HorizontalPositionKeyword): string {
  "use inline";
  if (v === HorizontalPositionKeyword.Left) return "left";
  return "right";
}

export function horizontalPositionKeywordIntoLengthPercentage(self: HorizontalPositionKeyword): DimensionPercentage<LengthValue> {
  "use inline";
  if (self === HorizontalPositionKeyword.Left) return dimensionPercentageZero();
  return { kind: DimensionPercentageKind.Percentage, value: Math.fround(1) };
}

function strFromVerticalPositionKeyword(v: VerticalPositionKeyword): string {
  "use inline";
  if (v === VerticalPositionKeyword.Top) return "top";
  return "bottom";
}

function verticalPositionKeywordFromAsciiCaseInsensitive(ident: Bytes): VerticalPositionKeyword | null {
  return keywords48GetAsciiCaseInsensitive(ident);
}

export function verticalPositionKeywordParse(input: Pinned<Parser>): VerticalPositionKeyword {
  return EnumPropertyParse<VerticalPositionKeyword>(input, verticalPositionKeywordFromAsciiCaseInsensitive);
}

export function verticalPositionKeywordParseParse(input: Pinned<Parser>): VerticalPositionKeyword {
  return EnumPropertyParse<VerticalPositionKeyword>(input, verticalPositionKeywordFromAsciiCaseInsensitive);
}

export function verticalPositionKeywordToCss(self: VerticalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromVerticalPositionKeyword);
}

export function verticalPositionKeywordToCssToCss(self: VerticalPositionKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromVerticalPositionKeyword);
}

export function verticalPositionKeywordIntoLengthPercentage(self: VerticalPositionKeyword): DimensionPercentage<LengthValue> {
  "use inline";
  if (self === VerticalPositionKeyword.Top) return dimensionPercentageZero();
  return { kind: DimensionPercentageKind.Percentage, value: Math.fround(1) };
}

function positionComponentParse_HorizontalPositionKeyword2(input: Pinned<Parser>): PositionComponent<HorizontalPositionKeyword> {
  return positionComponentParse<HorizontalPositionKeyword>(input, horizontalPositionKeywordParseParse);
}

function positionComponentParse_VerticalPositionKeyword2(input: Pinned<Parser>): PositionComponent<VerticalPositionKeyword> {
  return positionComponentParse<VerticalPositionKeyword>(input, verticalPositionKeywordParseParse);
}
