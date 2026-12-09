// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { Buf } from "../rust/buf.ts";
import { Vec } from "../rust/vec.ts";
import { aim, aimed, boxed } from "../rust/pointers.ts";
import type { Aim, One } from "../rust/pointers.ts";
import { AliasData } from "./records.ts";
import type { AvailableLocales } from "./records.ts";
import { CharNames, CollationTailoring } from "./records-2.ts";
import { EraRules, FastTrieU81 } from "./records-3.ts";
import type { Engine } from "./records-3.ts";
import { HashMapU8sOptionDayPeriodRules, KeyTypeData } from "./records-4.ts";
import { LikelySubtags } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Normalizer2, Normalizer2Impl } from "./records-7.ts";
import { Regions, ResourceTable } from "./records-8.ts";
import { UCPTrie, UResourceBundle, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode, UnitExtras } from "./records-11.ts";

export function onceBoxInitialize_AtomicRefLocaleFn(
  onceBox: Gc<Ref<Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null>>,
  init: () => Gc<Ref<LocidStorage>> | null,
): Gc<Ref<Gc<Ref<LocidStorage>> | null>> {
  "use cold";
  const value: Gc<Ref<Gc<Ref<LocidStorage>> | null>> = boxed<Gc<Ref<LocidStorage>> | null>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null;
    onceBox.value = value;
  }
  const box: Gc<Ref<Gc<Ref<LocidStorage>> | null>> = onceBox.value!;
  return box;
}

export function onceBoxInitialize_EngineFn(onceBox: One<Gc<Ref<Engine>> | null>, init: () => Engine): Engine {
  "use cold";
  const value: Gc<Ref<Engine>> = boxed<Engine>(init());
  if (onceBox[0] === null) {
    onceBox[0] = null as Gc<Ref<Engine>> | null;
    onceBox[0] = value;
  }
  return onceBox[0]!.value;
}

export function onceBoxInitialize_Normalizer2s2Fn(
  onceBox: Aim<Gc<Ref<[Normalizer2, Normalizer2]>> | null>,
  init: () => [Normalizer2, Normalizer2],
): [Normalizer2, Normalizer2] {
  "use cold";
  const value: Gc<Ref<[Normalizer2, Normalizer2]>> = boxed<[Normalizer2, Normalizer2]>(init());
  if (aimed<Gc<Ref<[Normalizer2, Normalizer2]>> | null>(onceBox) === null) {
    aim<Gc<Ref<[Normalizer2, Normalizer2]>> | null>(onceBox, null);
    aim<Gc<Ref<[Normalizer2, Normalizer2]>> | null>(onceBox, value);
  }
  return aimed<Gc<Ref<[Normalizer2, Normalizer2]>> | null>(onceBox)!.value;
}

export function onceBoxInitialize_ResultAliasDataUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<AliasData> | ThrownUErrorCode,
): Pinned<AliasData> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> = boxed<Pinned<AliasData> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultArcCollationTailoringUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<CollationTailoring> | ThrownUErrorCode,
): Pinned<CollationTailoring> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> = boxed<Pinned<CollationTailoring> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultAvailableLocalesUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<AvailableLocales | ThrownUErrorCode>> | null>>,
  init: () => AvailableLocales | ThrownUErrorCode,
): AvailableLocales | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<AvailableLocales | ThrownUErrorCode>> = boxed<AvailableLocales | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<AvailableLocales | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultCharNamesUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<CharNames> | ThrownUErrorCode,
): Pinned<CharNames> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> = boxed<Pinned<CharNames> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultEraRulesUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<EraRules | ThrownUErrorCode>> | null>>,
  init: () => EraRules | ThrownUErrorCode,
): EraRules | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<EraRules | ThrownUErrorCode>> = boxed<EraRules | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<EraRules | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultFastTrieU81UErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null>>,
  init: () => FastTrieU81 | ThrownUErrorCode,
): FastTrieU81 | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<FastTrieU81 | ThrownUErrorCode>> = boxed<FastTrieU81 | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultHashMapU8sOptionDayPeriodRulesUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> | null>>,
  init: () => HashMapU8sOptionDayPeriodRules | ThrownUErrorCode,
): HashMapU8sOptionDayPeriodRules | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> = boxed<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>(
    init(),
  );
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultKeyTypeDataUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null>>,
  init: () => KeyTypeData | ThrownUErrorCode,
): KeyTypeData | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<KeyTypeData | ThrownUErrorCode>> = boxed<KeyTypeData | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultLikelySubtagsUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<LikelySubtags> | ThrownUErrorCode,
): Pinned<LikelySubtags> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> = boxed<Pinned<LikelySubtags> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultNormalizer2ImplUErrorCodeFn(
  onceBox: Aim<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>,
  init: () => Pinned<Normalizer2Impl> | ThrownUErrorCode,
): Pinned<Normalizer2Impl> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> = boxed<Pinned<Normalizer2Impl> | ThrownUErrorCode>(init());
  if (aimed<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(onceBox) === null) {
    aim<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(onceBox, null);
    aim<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(onceBox, value);
  }
  return aimed<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(onceBox)!.value;
}

export function onceBoxInitialize_ResultRegionsUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Regions> | ThrownUErrorCode,
): Pinned<Regions> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> = boxed<Pinned<Regions> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultResourceTableUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<ResourceTable> | ThrownUErrorCode,
): Pinned<ResourceTable> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> = boxed<Pinned<ResourceTable> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultUCPTries3UErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> | null>>,
  init: () => [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode,
): [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> = boxed<
    [Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode
  >(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultUnicodeSetUErrorCodeFn(
  onceBox: One<Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null>,
  init: () => Pinned<UnicodeSet> | ThrownUErrorCode,
): Pinned<UnicodeSet> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> = boxed<Pinned<UnicodeSet> | ThrownUErrorCode>(init());
  if (onceBox[0] === null) {
    onceBox[0] = null as Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null;
    onceBox[0] = value;
  }
  return onceBox[0]!.value;
}

export function onceBoxInitialize_ResultUnitExtrasUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<UnitExtras | ThrownUErrorCode>> | null>>,
  init: () => UnitExtras | ThrownUErrorCode,
): UnitExtras | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<UnitExtras | ThrownUErrorCode>> = boxed<UnitExtras | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<UnitExtras | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultVecResourceTableUErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode,
): Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode>> = boxed<
    Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode
  >(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<Vec<Pinned<ResourceTable>>> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_ResultVecU32UErrorCodeFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<Vec<u32>> | ThrownUErrorCode,
): Pinned<Vec<u32>> | ThrownUErrorCode {
  "use cold";
  const value: Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> = boxed<Pinned<Vec<u32>> | ThrownUErrorCode>(init());
  if (onceBox.value === null) {
    onceBox.value = null as Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null;
    onceBox.value = value;
  }
  return onceBox.value!.value;
}

export function onceBoxInitialize_UResourceBundleFn(
  onceBox: Gc<Ref<Pinned<UResourceBundle> | null>>,
  init: () => Pinned<UResourceBundle>,
): Pinned<UResourceBundle> {
  "use cold";
  const value = init();
  if (onceBox.value === null) {
    onceBox.value = null as Pinned<UResourceBundle> | null;
    onceBox.value = value;
  }
  return onceBox.value!;
}

export function onceBoxInitialize_VecU8Fn(onceBox: Gc<Ref<Pinned<Buf> | null>>, init: () => Pinned<Buf>): Pinned<Buf> {
  "use cold";
  const value = init();
  if (onceBox.value === null) {
    onceBox.value = null as Pinned<Buf> | null;
    onceBox.value = value;
  }
  return onceBox.value!;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_AliasDataFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<AliasData>,
): Pinned<AliasData> {
  let result: Pinned<AliasData>;
  try {
    const x: Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultAliasDataUErrorCodeFn(onceBox, (): Pinned<AliasData> | ThrownUErrorCode => {
            let result2: Pinned<AliasData> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<AliasData> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<AliasData> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_ArcCollationTailoringFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<CollationTailoring>,
): Pinned<CollationTailoring> {
  let result: Pinned<CollationTailoring>;
  try {
    const x: Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultArcCollationTailoringUErrorCodeFn(onceBox, (): Pinned<CollationTailoring> | ThrownUErrorCode => {
            let result2: Pinned<CollationTailoring> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<CollationTailoring> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<CollationTailoring> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_AvailableLocalesFn(
  onceBox: Gc<Ref<Gc<Ref<AvailableLocales | ThrownUErrorCode>> | null>>,
  init: () => AvailableLocales,
): AvailableLocales {
  let result: AvailableLocales;
  try {
    const x: Gc<Ref<AvailableLocales | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultAvailableLocalesUErrorCodeFn(onceBox, (): AvailableLocales | ThrownUErrorCode => {
            let result2: AvailableLocales | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: AvailableLocales | ThrownUErrorCode = result2;
            return result22;
          })
    ) as AvailableLocales | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_CharNamesFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<CharNames>,
): Pinned<CharNames> {
  let result: Pinned<CharNames>;
  try {
    const x: Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultCharNamesUErrorCodeFn(onceBox, (): Pinned<CharNames> | ThrownUErrorCode => {
            let result2: Pinned<CharNames> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<CharNames> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<CharNames> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_EraRulesFn(
  onceBox: Gc<Ref<Gc<Ref<EraRules | ThrownUErrorCode>> | null>>,
  init: () => EraRules,
): EraRules {
  let result: EraRules;
  try {
    const x: Gc<Ref<EraRules | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultEraRulesUErrorCodeFn(onceBox, (): EraRules | ThrownUErrorCode => {
            let result2: EraRules | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: EraRules | ThrownUErrorCode = result2;
            return result22;
          })
    ) as EraRules | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_FastTrieU81Fn(
  onceBox: Gc<Ref<Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null>>,
  init: () => FastTrieU81,
): FastTrieU81 {
  let result: FastTrieU81;
  try {
    const x: Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultFastTrieU81UErrorCodeFn(onceBox, (): FastTrieU81 | ThrownUErrorCode => {
            let result2: FastTrieU81 | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: FastTrieU81 | ThrownUErrorCode = result2;
            return result22;
          })
    ) as FastTrieU81 | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_HashMapU8sOptionDayPeriodRulesFn(
  onceBox: Gc<Ref<Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> | null>>,
  init: () => HashMapU8sOptionDayPeriodRules,
): HashMapU8sOptionDayPeriodRules {
  let result: HashMapU8sOptionDayPeriodRules;
  try {
    const x: Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultHashMapU8sOptionDayPeriodRulesUErrorCodeFn(
            onceBox,
            (): HashMapU8sOptionDayPeriodRules | ThrownUErrorCode => {
              let result2: HashMapU8sOptionDayPeriodRules | ThrownUErrorCode;
              try {
                result2 = init();
              } catch (e) {
                if (!(e instanceof ThrownUErrorCode)) throw e;
                result2 = e;
              }
              const result22: HashMapU8sOptionDayPeriodRules | ThrownUErrorCode = result2;
              return result22;
            },
          )
    ) as HashMapU8sOptionDayPeriodRules | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_KeyTypeDataFn(
  onceBox: Gc<Ref<Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null>>,
  init: () => KeyTypeData,
): KeyTypeData {
  let result: KeyTypeData;
  try {
    const x: Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultKeyTypeDataUErrorCodeFn(onceBox, (): KeyTypeData | ThrownUErrorCode => {
            let result2: KeyTypeData | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: KeyTypeData | ThrownUErrorCode = result2;
            return result22;
          })
    ) as KeyTypeData | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_LikelySubtagsFn(
  onceBox: Gc<Ref<Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> | null>>,
  init: () => Pinned<LikelySubtags>,
): Pinned<LikelySubtags> {
  let result: Pinned<LikelySubtags>;
  try {
    const x: Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> | null = onceBox.value;
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultLikelySubtagsUErrorCodeFn(onceBox, (): Pinned<LikelySubtags> | ThrownUErrorCode => {
            let result2: Pinned<LikelySubtags> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<LikelySubtags> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<LikelySubtags> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}

/** Like `get_or_try_init`, but stores an error of `init` too. */
export function onceBoxGetOrInitCachingErr_Normalizer2ImplFn(
  onceBox: Aim<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>,
  init: () => Pinned<Normalizer2Impl>,
): Pinned<Normalizer2Impl> {
  let result: Pinned<Normalizer2Impl>;
  try {
    const x: Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null = aimed<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>(
      onceBox,
    );
    const result2 = (
      x !== null
        ? x.value
        : onceBoxInitialize_ResultNormalizer2ImplUErrorCodeFn(onceBox, (): Pinned<Normalizer2Impl> | ThrownUErrorCode => {
            let result2: Pinned<Normalizer2Impl> | ThrownUErrorCode;
            try {
              result2 = init();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = e;
            }
            const result22: Pinned<Normalizer2Impl> | ThrownUErrorCode = result2;
            return result22;
          })
    ) as Pinned<Normalizer2Impl> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(e.error);
  }
  return result;
}
