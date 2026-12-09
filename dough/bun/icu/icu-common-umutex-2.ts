// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { Vec } from "../rust/vec.ts";
import type { One } from "../rust/pointers.ts";
import { Regions, ResourceTable } from "./records-8.ts";
import { UCPTrie, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode, UnitExtras } from "./records-11.ts";
import {
  onceBoxInitialize_ResultRegionsUErrorCodeFn,
  onceBoxInitialize_ResultResourceTableUErrorCodeFn,
  onceBoxInitialize_ResultUCPTries3UErrorCodeFn,
  onceBoxInitialize_ResultUnicodeSetUErrorCodeFn,
  onceBoxInitialize_ResultUnitExtrasUErrorCodeFn,
  onceBoxInitialize_ResultVecResourceTableUErrorCodeFn,
  onceBoxInitialize_ResultVecU32UErrorCodeFn,
} from "./icu-common-umutex.ts";

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_RegionsFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Regions>,
): Pinned<Regions> {
  let result: Pinned<Regions>;
  try {
    const x: Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultRegionsUErrorCodeFn(onceBox, (): Pinned<Regions> | ThrownUErrorCode => {
            let result2: Pinned<Regions> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<Regions> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<Regions> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_ResourceTableFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<ResourceTable>,
): Pinned<ResourceTable> {
  let result: Pinned<ResourceTable>;
  try {
    const x: Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultResourceTableUErrorCodeFn(onceBox, (): Pinned<ResourceTable> | ThrownUErrorCode => {
            let result2: Pinned<ResourceTable> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<ResourceTable> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<ResourceTable> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_UCPTries3Fn(
  onceBox: Gc<Ref<Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> | null>>,
  init: () => [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>],
): [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] {
  let result: [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>];
  try {
    const x: Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultUCPTries3UErrorCodeFn(
            onceBox,
            (): [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode => {
              let result2: [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode;
              try {
                result2 = init();
              } catch (e) {
                if (!(e instanceof ThrownUErrorCode)) throw e;
                result2 = e;
              }
              const result22: [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode = result2;
              return result22;
            },
          )
    ) as [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_UnicodeSetFn(
  onceBox: One<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>,
  init: () => Pinned<UnicodeSet>,
): Pinned<UnicodeSet> {
  let result: Pinned<UnicodeSet>;
  try {
    const x: Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null = onceBox[0];
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultUnicodeSetUErrorCodeFn(onceBox, (): Pinned<UnicodeSet> | ThrownUErrorCode => {
            let result2: Pinned<UnicodeSet> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<UnicodeSet> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<UnicodeSet> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_UnitExtrasFn(
  onceBox: Gc<Ref<Gc<Ref<UnitExtras | ThrownUErrorCode>> | null>>,
  init: () => UnitExtras,
): UnitExtras {
  let result: UnitExtras;
  try {
    const x: Gc<Ref<UnitExtras | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultUnitExtrasUErrorCodeFn(onceBox, (): UnitExtras | ThrownUErrorCode => {
            let result2: UnitExtras | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: UnitExtras | ThrownUErrorCode = result2;
            return result22;
          })
    ) as UnitExtras | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_VecResourceTableFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Vec<Pinned<ResourceTable>>>,
): Pinned<Vec<Pinned<ResourceTable>>> {
  let result: Pinned<Vec<Pinned<ResourceTable>>>;
  try {
    const x: Gc<Ref<Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultVecResourceTableUErrorCodeFn(onceBox, (): Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode => {
            let result2: Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_VecU32Fn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Vec<u32>>,
): Pinned<Vec<u32>> {
  let result: Pinned<Vec<u32>>;
  try {
    const x: Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultVecU32UErrorCodeFn(onceBox, (): Pinned<Vec<u32>> | ThrownUErrorCode => {
            let result2: Pinned<Vec<u32>> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<Vec<u32>> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<Vec<u32>> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}
