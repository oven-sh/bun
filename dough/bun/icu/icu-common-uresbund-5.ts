// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { Opened } from "./records-7.ts";
import { ResourceTable } from "./records-8.ts";
import { SplitIterator } from "./records-9.ts";
import { UKeywordsContext, UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_INSTALLEDLOCALES } from "./literals.ts";
import { BYTES_RES__INDEX } from "./literals-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleKeyOfItem, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { resourceTableKeyUnlessAlias, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

/** Returns the keys of the table `keyword` in all bundles of a tree, except "default" and "private-...". */
export function uresGetKeywordValues(tree: Bytes | null, keyword: Bytes): UKeywordsContext {
  const x = entryOpenDirect(tree, BYTES_RES__INDEX);
  const installed = pinned(uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), BYTES_INSTALLEDLOCALES));
  const values = pinned(new Buf());
  let result: Pinned<ResourceTable> | null;
  try {
    result = resourceValueGetTable(installed.resource);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const end = installed.size;
  for (let i = 0; i < end; i++) {
    let result2: Bytes | null | ThrownUErrorCode;
    try {
      const key: Bytes | null = result !== null ? resourceTableKeyUnlessAlias(result, i) : null;
      result2 = key === null ? uResourceBundleKeyOfItem(installed, i) : key;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const result3 = result2;
    if (result3 === null) break;
    let result4: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      const result5 = result3 as Bytes | ThrownUErrorCode;
      if (result5 instanceof ThrownUErrorCode) throw result5;
      const value: usize | null = indexOfChar(result5, 0);
      const to = value !== null ? value : 0;
      let x2: Bytes;
      if (to <= result5.length) {
        const value2: Bytes = cut(result5, 0, to);
        x2 = value2;
      } else {
        x2 = NOTHING;
      }
      const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
      result4 = pinned(openWithType(tree, x2, UResOpenType.LocaleDefaultRoot, lent));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = e;
    }
    if (!!(result4 instanceof ThrownUErrorCode)) continue;
    const bundle = result4 as Pinned<UResourceBundle>;
    let result5: Pinned<UResourceBundle> | ThrownUErrorCode;
    try {
      result5 = pinned(uResourceBundleGetByKey(bundle, keyword));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result5 = e;
    }
    if (!!(result5 instanceof ThrownUErrorCode)) continue;
    const table = result5 as Pinned<UResourceBundle>;
    let result6: Pinned<ResourceTable> | null;
    try {
      result6 = resourceValueGetTable(table.resource);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result6 = null;
    }
    const end2 = table.size;
    for (let i2 = 0; i2 < end2; i2++) {
      let result7: Bytes | null | ThrownUErrorCode;
      try {
        const key: Bytes | null = result6 !== null ? resourceTableKeyUnlessAlias(result6, i2) : null;
        result7 = key === null ? uResourceBundleKeyOfItem(table, i2) : key;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result7 = e;
      }
      let result8: Bytes | null | undefined;
      try {
        if (result7 instanceof ThrownUErrorCode) throw result7;
        result8 = result7;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result8 = undefined;
      }
      if (result8 === undefined) break;
      if (result8 === null) continue;
      const key: Bytes = result8 as Bytes;
      const value: usize | null = indexOfChar(key, 0);
      const to = value !== null ? value : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value2: Bytes = cut(key, 0, to);
        x2 = value2;
      } else {
        x2 = NOTHING;
      }
      let holds: boolean = !(x2.length === 0 || isText(x2, "default")) && !startsWithText(x2, "private-");
      if (holds) {
        const room = pinned(new SplitIterator(values.bytes(), 0, BYTES_0));
        let iterator: Pinned<SplitIterator> = room;
        let found: boolean = false;
        for (;;) {
          const next: Bytes | null = splitIteratorNext(iterator);
          if (next === null) break;
          if (isSame(next, x2)) {
            found = true;
            break;
          }
        }
        holds = !found;
      }
      if (holds) {
        values.add(x2);
        values.push(0);
      }
    }
  }
  return new UKeywordsContext(values.moved(), 0);
}
