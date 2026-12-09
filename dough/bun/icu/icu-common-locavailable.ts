// Made by tools/from-rust/bun.sh.
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { U_MISSING_RESOURCE_ERROR } from "./constants-3.ts";
import { ResourceTable, ResourceValue } from "./records-8.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_RES__INDEX } from "./literals-2.ts";
import { INSTALLED_LOCALES_INSTALLED } from "./tables-3.ts";
import { FnAsResourceSink } from "./behind.ts";
import { onceBoxGetOrInitCachingErr_ResourceTableFn } from "./icu-common-umutex-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";

/** The list of an ancestor of the bundle replaces the list of the bundle. */
export function locavailableLoad(): Pinned<ResourceTable> {
  let installed: Pinned<ResourceTable> | null = null as Pinned<ResourceTable> | null;
  const sink = (root: ResourceValue): void => {
    const self = resourceValueGetTable(root);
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
      if (isText(x2, "InstalledLocales")) {
        installed = resourceValueGetTable(value);
      } else if (isText(x2, "AliasLocales")) {
        resourceValueGetTable(value);
      }
    }
  };
  const x = entryOpenDirect(null, BYTES_RES__INDEX);
  uresGetAllItemsWithFallback(pinned(uResourceBundleRoot(x, x)), NOTHING, new FnAsResourceSink(sink));
  const x2: Pinned<ResourceTable> | null = installed;
  if (x2 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
  return x2;
}

export function locavailableUlocGetAvailable(offset: usize): Bytes | null {
  let result: Pinned<ResourceTable> | null;
  try {
    result = onceBoxGetOrInitCachingErr_ResourceTableFn(INSTALLED_LOCALES_INSTALLED, locavailableLoad);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  const x2 = result.items;
  const length = x2.second;
  let x: Bytes | null;
  if (offset < length) {
    let result2: Bytes | null;
    try {
      result2 = fromBytesUntilNul(resourceDataKeyAt(result.origin.entry.data, result.keys, offset));
    } catch (e) {
      if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
      result2 = null;
    }
    let x3: Bytes;
    if (result2 !== null) {
      const value: Bytes = result2 as Bytes;
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    x = x3;
  } else {
    x = null;
  }
  return x;
}
