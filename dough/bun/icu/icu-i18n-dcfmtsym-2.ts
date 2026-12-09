// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed } from "../rust/buf.ts";
import { aim, aimed } from "../rust/pointers.ts";
import type { Aim } from "../rust/pointers.ts";
import { U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { DecimalFormatSymbols } from "./records-3.ts";
import { ResourceValue } from "./records-8.ts";
import { Spacing } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_CURRENCYSPACING } from "./literals.ts";
import { FnAsResourceSink, ToCurrencyMatchOfSpacing, ToInsertBetweenOfSpacing, ToSurroundingMatchOfSpacing } from "./behind.ts";
import { SPACING_DEFAULT } from "./icu-i18n-dcfmtsym.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";

export function decimalFormatSymbolsLoadSpacing(decimalFormatSymbols: Pinned<DecimalFormatSymbols>, bundle: Pinned<UResourceBundle>): void {
  const hasBefore: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const hasAfter: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const sink = (sides: ResourceValue): void => {
    const self = resourceValueGetTable(sides);
    const origin = self.origin;
    const keys = self.keys;
    const items = self.items;
    const length = items.second;
    for (let i = 0; i < length; i++) {
      const key: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
      const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
      const value2: usize | null = indexOfChar(key, 0);
      const to = value2 !== null ? value2 : 0;
      let x: Bytes;
      if (to <= key.length) {
        const value3: Bytes = cut(key, 0, to);
        x = value3;
      } else {
        x = NOTHING;
      }
      const x2: Bytes = x;
      let x3: [Gc<Ref<boolean>>, Pinned<Spacing>];
      if (isText(x2, "beforeCurrency")) {
        x3 = [hasBefore, decimalFormatSymbols.beforeCurrency];
      } else if (isText(x2, "afterCurrency")) {
        x3 = [hasAfter, decimalFormatSymbols.afterCurrency];
      } else {
        continue;
      }
      const x32: [Gc<Ref<boolean>>, Pinned<Spacing>] = x3;
      const has: Gc<Ref<boolean>> = x32[0];
      const spacing = x32[1];
      has.value = true as boolean;
      const self2 = resourceValueGetTable(value);
      const origin2 = self2.origin;
      const keys2 = self2.keys;
      const items2 = self2.items;
      const length2 = items2.second;
      for (let i2 = 0; i2 < length2; i2++) {
        const key2: Bytes = resourceDataKeyAt(origin2.entry.data, keys2, i2);
        const value3 = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
        const value4: usize | null = indexOfChar(key2, 0);
        const to2 = value4 !== null ? value4 : 0;
        let x4: Bytes;
        if (to2 <= key2.length) {
          const value5: Bytes = cut(key2, 0, to2);
          x4 = value5;
        } else {
          x4 = NOTHING;
        }
        const x42: Bytes = x4;
        let x5: Aim<Bytes>;
        if (isText(x42, "currencyMatch")) {
          x5 = new ToCurrencyMatchOfSpacing(spacing);
        } else if (isText(x42, "surroundingMatch")) {
          x5 = new ToSurroundingMatchOfSpacing(spacing);
        } else if (isText(x42, "insertBetween")) {
          x5 = new ToInsertBetweenOfSpacing(spacing);
        } else {
          continue;
        }
        const x52: Aim<Bytes> = x5;
        const rows: Bytes = aimed<Bytes>(x52);
        if (Math.trunc(rows.length / 2) === 0) {
          const x6: Bytes | null = resGetDataString(value3.entry.data, value3.res);
          if (x6 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
          const to3 = Math.trunc(x6.length / 2);
          let x7: Bytes;
          if (to3 > 0) {
            const to4 = to3 - 1;
            const units: Bytes = x6.subarray(0, to4 * 2);
            x7 = units;
          } else {
            x7 = listed([]);
          }
          const x72: Bytes = x7;
          aim<Bytes>(x52, x72);
        }
      }
    }
  };
  uresGetAllItemsWithFallback(bundle, BYTES_CURRENCYSPACING, new FnAsResourceSink(sink));
  if (!hasBefore.value || !hasAfter.value) {
    const next = SPACING_DEFAULT();
    decimalFormatSymbols.beforeCurrency.become(SPACING_DEFAULT());
    decimalFormatSymbols.afterCurrency.become(next);
  }
}
