// Made by tools/from-rust/bun.sh.
import { clz64, ctz64, int, u64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { NOTHING, cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { ilog10U64 } from "../rust/rare.ts";
import { MAX_LONG } from "./constants.ts";
import { BcdKind } from "./records.ts";
import type { Bcd } from "./records.ts";
import { DecimalQuantity, DigitBytesKind } from "./records-3.ts";
import { PluralOperand } from "./records-8.ts";
import {
  decimalQuantityAbsoluteValue,
  decimalQuantityDigits,
  decimalQuantitySetBcdToZero,
  decimalQuantityShiftRight,
  decimalQuantityToFractionLong,
  decimalQuantityTruncatedInteger,
} from "./icu-i18n-number-decimalquantity.ts";
import { slicesEqual_U8 } from "./icu-common-slice-ext.ts";

/** Sets the digits to those of `n` * 10^`scale`. Call after `set_bcd_to_zero`. `n` must not be 0. */
export function decimalQuantityReadLongToBcd(decimalQuantity: Pinned<DecimalQuantity>, n: u64, scale: i32): void {
  decimalQuantity.scale = scale;
  while (n > MAX_LONG && n % 10n === 0n) {
    n /= 10n;
    decimalQuantity.scale = (decimalQuantity.scale + 1) | 0;
  }
  if (n > MAX_LONG) {
    decimalQuantity.precision = ((ilog10U64(n) | 0) + 1) | 0;
    const bytes: Bytes = zeros(40);
    const to = Math.max(decimalQuantity.precision, 0);
    let x: Bytes;
    if (to <= 40) {
      const value: Bytes = cut(bytes, 0, to);
      x = value;
    } else {
      x = NOTHING;
    }
    for (let i = 0; i < x.length; i++) {
      x[i] = int(n % 10n);
      n /= 10n;
    }
    decimalQuantity.bcd = { kind: BcdKind.Bytes, value: { kind: DigitBytesKind.Inline, value: kept(bytes) } } as Bcd;
    return;
  }
  let bcdLong2: u64 = 0n as u64;
  let shift: i32 = 0 as i32;
  while (n !== 0n) {
    bcdLong2 |= wrapU64((n % 10n) << u64(shift));
    n /= 10n;
    shift = (shift + 4) | 0;
  }
  decimalQuantitySetCompactLong(decimalQuantity, bcdLong2);
}

/** Stores `bcd_long`, which must not be 0, without its trailing zeros. */
export function decimalQuantitySetCompactLong(decimalQuantity: Pinned<DecimalQuantity>, bcdLong2: u64): void {
  "use inline";
  const delta = 0 + Math.trunc(ctz64(bcdLong2) / 4);
  decimalQuantity.bcd = { kind: BcdKind.Long, value: bcdLong2 >> u64(delta * 4) } as Bcd;
  decimalQuantity.scale = (decimalQuantity.scale + delta) | 0;
  decimalQuantity.precision = (((16 - delta) >>> 0) - (0 + Math.trunc(clz64(bcdLong2) / 4))) | 0;
}

/** Removes leading and trailing zeros, and switches to `Bcd::Long` if the digits fit. */
export function decimalQuantityCompact(decimalQuantity: Pinned<DecimalQuantity>): void {
  const x = decimalQuantity.bcd;
  switch (x.kind) {
    case BcdKind.Long: {
      if (x.value === 0n) {
        decimalQuantitySetBcdToZero(decimalQuantity);
        return;
      }
      const bcdLong2 = x.value;
      decimalQuantitySetCompactLong(decimalQuantity, bcdLong2);
      return;
    }
    case BcdKind.Bytes: {
      const bytes = x.value;
      let x2: Bytes;
      if (bytes.kind === DigitBytesKind.Inline) {
        const digits = bytes.value;
        x2 = digits;
      } else {
        const digits = bytes.value;
        x2 = digits.bytes();
      }
      const to = Math.max(decimalQuantity.precision, 0);
      let x3: Bytes;
      if (to <= x2.length) {
        const value: Bytes = cut(x2, 0, to);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      let count = 0;
      for (const item of x3) {
        if (item !== 0) break;
        count++;
      }
      const delta = count | 0;
      if (delta === decimalQuantity.precision) {
        decimalQuantitySetBcdToZero(decimalQuantity);
        return;
      }
      let count2 = 0;
      for (let i = x3.length - 1; i >= 0; i--) {
        const item = x3[i];
        if (item !== 0) break;
        count2++;
      }
      decimalQuantity.precision = (decimalQuantity.precision - (count2 | 0)) | 0;
      decimalQuantityShiftRight(decimalQuantity, delta);
      if (decimalQuantity.precision <= 16) {
        const room: Bytes = zeros(16);
        const all = decimalQuantityDigits(decimalQuantity, room);
        let sum: u64 = 0n;
        for (let i = all.length - 1; i >= 0; i--) {
          sum = wrapU64(sum << 4n) | u64(all[i]);
        }
        decimalQuantity.bcd = { kind: BcdKind.Long, value: sum } as Bcd;
        return;
      }
      return;
    }
  }
  unreachable();
}

export function decimalQuantityEq(decimalQuantity: Pinned<DecimalQuantity>, other: Pinned<DecimalQuantity>): boolean {
  const fields = (dq: Pinned<DecimalQuantity>): [i32, i32, u8, i32, i32] => [dq.scale, dq.precision, dq.flags, dq.lReqPos, dq.rReqPos];
  const pair: [i32, i32, u8, i32, i32] = fields(decimalQuantity);
  const pair2: [i32, i32, u8, i32, i32] = fields(other);
  let holds: boolean = pair[0] === pair2[0] && pair[1] === pair2[1] && pair[2] === pair2[2] && pair[3] === pair2[3] && pair[4] === pair2[4];
  if (holds) {
    const room: Bytes = zeros(16);
    const x: Bytes = decimalQuantityDigits(decimalQuantity, room);
    const room2: Bytes = zeros(16);
    holds = slicesEqual_U8(x, decimalQuantityDigits(other, room2));
  }
  return holds;
}

export function decimalQuantityGetPluralOperand(decimalQuantity: Pinned<DecimalQuantity>, operand: PluralOperand): number {
  switch (operand) {
    case PluralOperand.I: {
      return Number(decimalQuantityTruncatedInteger(decimalQuantity));
    }
    case PluralOperand.F: {
      return Number(decimalQuantityToFractionLong(decimalQuantity, true));
    }
    case PluralOperand.T: {
      return Number(decimalQuantityToFractionLong(decimalQuantity, false));
    }
    case PluralOperand.V: {
      return Math.max((((0 - Math.min(decimalQuantity.rReqPos, decimalQuantity.scale)) | 0) - decimalQuantity.exponent) | 0, 0) as number;
    }
    case PluralOperand.E: {
      return decimalQuantity.exponent as number;
    }
    default: {
      return decimalQuantityAbsoluteValue(decimalQuantity);
    }
  }
}
