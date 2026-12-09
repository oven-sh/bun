// Made by tools/from-rust/bun.sh.
import { DecimalFormatProperties } from "./records-3.ts";

export function decimalFormatPropertiesDefault(): DecimalFormatProperties {
  "use inline";
  return new DecimalFormatProperties(false, false, -1, true, 0, -1, -1, -1, -1, -1, -1, -1, -1, null, 0, -1);
}

/** Ignores primary grouping, and integer and fraction digits. */
export function decimalFormatPropertiesEqualsDefaultExceptFastFormat(decimalFormatProperties: Pinned<DecimalFormatProperties>): boolean {
  "use inline";
  return (
    !decimalFormatProperties.decimalSeparatorAlwaysShown &&
    decimalFormatProperties.magnitudeMultiplier === 0 &&
    decimalFormatProperties.maximumSignificantDigits === -1 &&
    decimalFormatProperties.minimumExponentDigits === -1 &&
    decimalFormatProperties.minimumGroupingDigits === -1 &&
    decimalFormatProperties.padder === null &&
    decimalFormatProperties.roundingIncrement === 0 &&
    decimalFormatProperties.secondaryGroupingSize === -1
  );
}
