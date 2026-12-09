"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters, u64, wrapU64 } from "dough";
import { startsWithCaseInsensitiveAscii } from "../../bun-core/string/immutable.ts";
import { VENDOR_PREFIX_NONE, type VendorPrefix, vendorPrefixOrNone, vendorPrefixStripFrom } from "../index.ts";
import { BACKGROUND_PROPERTY_CLIP, type BackgroundProperty, backgroundPropertyTryFromPropertyId } from "./background.ts";
import {
  BORDER_PROPERTY_BORDER,
  BORDER_PROPERTY_BORDER_BLOCK_COLOR,
  BORDER_PROPERTY_BORDER_BLOCK_STYLE,
  BORDER_PROPERTY_BORDER_BLOCK_WIDTH,
  BORDER_PROPERTY_BORDER_COLOR,
  BORDER_PROPERTY_BORDER_INLINE_COLOR,
  BORDER_PROPERTY_BORDER_INLINE_STYLE,
  BORDER_PROPERTY_BORDER_INLINE_WIDTH,
  BORDER_PROPERTY_BORDER_STYLE,
  BORDER_PROPERTY_BORDER_WIDTH,
  type BorderProperty,
  borderPropertyTryFromPropertyId,
} from "./border.ts";
import { type BorderImageProperty, borderImagePropertyTryFromPropertyId } from "./border-image.ts";
import { CustomPropertyNameKind } from "./custom.ts";
import {
  type PropertyId,
  PropertyIdKind,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdFromString,
  propertyIdPrefix,
  propertyIdTag,
  propertyPropertyId,
  propertyResetsAll,
} from "./property-table.ts";

/** A set of the longhands that an `@supports` rule with a color fallback can set. */
export type Longhands = u64;

const LONGHANDS_BORDER_IMAGE_SHIFT: u32 = 24;

const LONGHANDS_BACKGROUND_SHIFT: u32 = 32;

const LONGHANDS_UNKNOWN_BACKGROUND: u64 = 0x1000000000000n; // 1n << 48

const LONGHANDS_BOX_SHADOW: u64 = 0x2000000000000n; // 1n << 49

const LONGHANDS_COLOR: u64 = 0x4000000000000n; // 1n << 50

const LONGHANDS_TEXT_SHADOW: u64 = 0x8000000000000n; // 1n << 51

export function longhandsOf(propertyId: PropertyId): Longhands {
  const tag = propertyIdTag(propertyId);
  switch (propertyId.kind) {
    case PropertyIdKind.Custom:
      if (propertyId.value.kind === CustomPropertyNameKind.Custom) {
        return 0n;
      }
      if (propertyId.value.kind === CustomPropertyNameKind.Unknown) {
        const name = propertyId.value.value;
        return longhandsOfUnknown(name);
      }
      break;
    case PropertyIdKind.Color:
      return LONGHANDS_COLOR;
    case PropertyIdKind.TextShadow:
      return LONGHANDS_TEXT_SHADOW;
    case PropertyIdKind.BoxShadow:
      return LONGHANDS_BOX_SHADOW;
    case PropertyIdKind.BackgroundClip:
      return wrapU64(u64(BACKGROUND_PROPERTY_CLIP) << u64(LONGHANDS_BACKGROUND_SHIFT));
    case PropertyIdKind.Background:
      return wrapU64(u64(0x1ff) << u64(LONGHANDS_BACKGROUND_SHIFT)) | LONGHANDS_UNKNOWN_BACKGROUND;
    case PropertyIdKind.Border:
      return u64(BORDER_PROPERTY_BORDER) | wrapU64(u64(31) << u64(LONGHANDS_BORDER_IMAGE_SHIFT));
  }
  const fromPropertyId: BorderProperty | null = borderPropertyTryFromPropertyId(tag);
  const borderImageProperty: BorderImageProperty | null = borderImagePropertyTryFromPropertyId(tag);
  const backgroundProperty: BackgroundProperty | null = backgroundPropertyTryFromPropertyId(propertyId);
  return (
    (fromPropertyId !== null ? u64(fromPropertyId) : 0n) |
    (borderImageProperty !== null ? wrapU64(u64(borderImageProperty) << u64(LONGHANDS_BORDER_IMAGE_SHIFT)) : 0n) |
    (backgroundProperty !== null ? wrapU64(u64(backgroundProperty) << u64(LONGHANDS_BACKGROUND_SHIFT)) : 0n)
  );
}

function longhandsOfUnknown(name: Bytes): Longhands {
  const rest: [VendorPrefix, Bytes] = vendorPrefixStripFrom(name);
  const prefix = rest[0];
  const restName: Bytes = rest[1];
  // `-webkit-background-size`
  const known: PropertyId = propertyIdFromString(restName);
  if (known.kind !== PropertyIdKind.Custom) return longhandsOf(known);
  // `-webkit-border-start`
  if (startsWithCaseInsensitiveAscii(restName, letters("background-"))) return LONGHANDS_UNKNOWN_BACKGROUND;
  if (prefix !== VENDOR_PREFIX_NONE && startsWithCaseInsensitiveAscii(restName, letters("border-"))) return 0xffffffn;
  return 0n;
}

/** Empty if a browser with P3 colors may drop the declaration. */
export function longhandsAlwaysSetBy(declaration: PropertyTableProperty): Longhands {
  if (propertyResetsAll(declaration)) return 0xffffffffffffffffn;
  const propertyId: PropertyId = propertyPropertyId(declaration);
  const isAlwaysValid: boolean =
    declaration.kind === PropertyTablePropertyKind.Unparsed
      ? declaration.value.isAlwaysValid() || declaration.value.value.isAnyKeyword([letters("revert")])
      : declaration.kind === PropertyTablePropertyKind.Custom
        ? false
        : true;
  if (isAlwaysValid && (vendorPrefixOrNone(propertyIdPrefix(propertyId)) & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE)
    return longhandsOf(propertyId);
  return 0n;
}

/** A logical side can be any physical side. */
export function longhandsInAnyWritingMode(self: Longhands): Longhands {
  let longhands: Longhands = self;
  const all: Lasting<[u32, u32, u32][]> = [
    [BORDER_PROPERTY_BORDER_BLOCK_COLOR, BORDER_PROPERTY_BORDER_INLINE_COLOR, BORDER_PROPERTY_BORDER_COLOR],
    [BORDER_PROPERTY_BORDER_BLOCK_WIDTH, BORDER_PROPERTY_BORDER_INLINE_WIDTH, BORDER_PROPERTY_BORDER_WIDTH],
    [BORDER_PROPERTY_BORDER_BLOCK_STYLE, BORDER_PROPERTY_BORDER_INLINE_STYLE, BORDER_PROPERTY_BORDER_STYLE],
  ];
  for (const [block, inline, physical] of all) {
    if ((self & u64((block | inline) >>> 0)) !== 0n) longhands |= u64(physical);
  }
  return longhands;
}

export function longhandsContains(self: Longhands, other: Longhands): boolean {
  return (self & other) === other;
}

export function longhandsIntersects(self: Longhands, other: Longhands): boolean {
  return (self & other) !== 0n;
}

export function longhandsInsert(self: Longhands, other: Longhands): Longhands {
  "use inline";
  self |= other;
  return self;
}
