// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables-5.ts";
import { load32, u64 } from "dough";
import { Ref, unreachable, wrappingSub } from "../rust/core.ts";
import { bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed, zeros } from "../rust/buf.ts";
import { Vec, filled, madeTimes, pinned } from "../rust/vec.ts";
import { afterHeader } from "../rust/icu.ts";
import {
  CHINA_OFFSET,
  COLLATIONFASTLATIN_MAX_SHORT,
  COMMON_SEC,
  COMMON_TER,
  IX_BYTE_TRIES_OFFSET,
  IX_COUNT,
  IX_EXTRA_DATA_OFFSET,
  IX_NORM_TRIE_OFFSET,
  IX_VALUE_MAPS_OFFSET,
  LOWER_CASE,
} from "./constants.ts";
import { MERGE_WEIGHT, UCAL_SATURDAY, UCAL_SUNDAY } from "./constants-2.ts";
import {
  UPROPS_ADDITIONAL_TRIE_INDEX,
  UPROPS_ADDITIONAL_VECTORS_INDEX,
  UPROPS_BLOCK_TRIE_INDEX,
  UPROPS_INDEX_COUNT,
  UPROPS_RESERVED_INDEX_8,
  UPROPS_SCRIPT_EXTENSIONS_INDEX,
  USCRIPT_KHMER,
  USCRIPT_LAO,
  USCRIPT_MYANMAR,
} from "./constants-3.ts";
import { AliasData, ArrayVecU830, Caches, CalendarField } from "./records.ts";
import type { AvailableLocales } from "./records.ts";
import { CharNames, ChnsecalSetting, CowCStrKind } from "./records-2.ts";
import { EraRules, FastCharKind, FastTrieU81 } from "./records-3.ts";
import type { FastChar } from "./records-3.ts";
import {
  HashMapCacheKeyUResourceDataEntry,
  HashMapOptionU8s2Bool,
  HashMapU16sMetaZonePeriods,
  HashMapU8sLocale,
  HashMapVecU8ResultArcCacheDataUErrorCode,
  HashMapVecU8ResultArcCollationTailoringUErrorCode,
  HashMapVecU8ResultArcDateFormatSymbolsUErrorCode,
  HashMapVecU8ResultArcListPatternsUErrorCode,
  HashMapVecU8ResultArcLocaleDataUErrorCode,
  HashMapVecU8ResultArcPluralRulesUErrorCode,
  HashMapVecU8ResultArcSimpleNumbersUErrorCode,
  HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode,
  HashMapVecU8ResultArcTimeZoneNamesUErrorCode,
  HashMapVecU8ResultArcVecU16UErrorCode,
  HashMapVecU8VecRule,
  KeyTypeData,
} from "./records-4.ts";
import { LikelySubtags, Loaded, LocalOptions, LocidFields, LocidNameKind, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Normalizer2, Normalizer2Impl, NumberFluentLayout } from "./records-7.ts";
import { PluralForm, PossibleWord, Regions, Relation } from "./records-8.ts";
import { Rule } from "./records-9.ts";
import {
  StyleType,
  Subtag11,
  Subtag3,
  UCPTrie,
  UNormalization2Mode,
  UResourceBundle,
  UTrie2,
  UTrie2ValueBits,
  UnicodeSet,
} from "./records-10.ts";
import { ThrownUErrorCode, UnitExtras, WeekData, WordScript } from "./records-11.ts";
import {
  BYTES_AF,
  BYTES_AM,
  BYTES_AR,
  BYTES_AS,
  BYTES_AZ,
  BYTES_BE,
  BYTES_BG,
  BYTES_BN,
  BYTES_BS,
  BYTES_CA,
  BYTES_CHOICE,
  BYTES_CS,
  BYTES_CY,
  BYTES_DA,
  BYTES_DE,
  BYTES_EL,
  BYTES_EN,
  BYTES_EN_0_0_0_0_0_0_0_0_0,
  BYTES_EN__US__POSIX_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0,
  BYTES_ES,
  BYTES_ET,
  BYTES_EU,
  BYTES_F0F1F2F3F4F5F6F7F8F9F10F11F12F,
  BYTES_FA,
  BYTES_FI,
  BYTES_FIL,
  BYTES_FR,
  BYTES_GA,
  BYTES_GL,
  BYTES_GU,
  BYTES_HE,
  BYTES_HI,
  BYTES_HR,
  BYTES_HU,
  BYTES_HY,
  BYTES_ICU__ENABLE__TENTATIVE__ERA_0,
  BYTES_ID,
  BYTES_IS,
  BYTES_IT,
  BYTES_JA,
  BYTES_JV,
  BYTES_KA,
  BYTES_KK,
  BYTES_KM,
  BYTES_KN,
  BYTES_KO,
  BYTES_KY,
} from "./literals.ts";
import {
  BYTES_LANG_0,
  BYTES_LC__ALL_0,
  BYTES_LC__MESSAGES_0,
  BYTES_LO,
  BYTES_LT,
  BYTES_LV,
  BYTES_MK,
  BYTES_ML,
  BYTES_MN,
  BYTES_MR,
  BYTES_MS,
  BYTES_MY,
  BYTES_NB,
  BYTES_NE,
  BYTES_NL,
  BYTES_NO,
  BYTES_OR,
  BYTES_OTHER,
  BYTES_PA,
  BYTES_PL,
  BYTES_PLURAL,
  BYTES_PS,
  BYTES_PT,
  BYTES_RO,
  BYTES_RU,
  BYTES_SD,
  BYTES_SELECT,
  BYTES_SELECTORDINAL,
  BYTES_SI,
  BYTES_SK,
  BYTES_SL,
  BYTES_SO,
  BYTES_SQ,
  BYTES_SR,
  BYTES_SV,
  BYTES_SW,
  BYTES_TA,
  BYTES_TE,
  BYTES_TH,
  BYTES_TK,
  BYTES_TR,
  BYTES_UK,
  BYTES_UR,
  BYTES_US_0,
  BYTES_UZ,
  BYTES_VI,
  BYTES_YUE,
  BYTES_ZH,
} from "./literals-2.ts";
import { BYTES_ZU } from "./literals-3.ts";
import { CHINESE_TABLE } from "./tables.ts";
import { NFC_BYTES } from "./tables-2.ts";
import { NEW_MOONS } from "./tables-3.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_3, SUBTAG_EMPTY_4, UPROPS } from "./tables-5.ts";
import { pack1 } from "./members.ts";
import { fromLatin1_38, fromLatin1_5 } from "./icu-common-utf16.ts";
import { timeToDay } from "./icu-i18n-gregoimp.ts";
import { normalizer2ImplInit } from "./icu-common-normalizer2impl.ts";
import { shouldChangeToVavDash } from "./icu-i18n-listformatter.ts";
import { zStrFromBuf } from "./core-util.ts";
import { uTrie2OpenFromSerialized } from "./icu-common-utrie2.ts";
import { ucpTrieOpen } from "./icu-common-ucptrie.ts";
import { LOCID_EMPTY } from "./icu-common-locid.ts";
import { offsetInKorea } from "./icu-i18n-chnsecal.ts";
import {
  hashMapDefault_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa,
  hashMapDefault_OptionU8s2BoolBuildHasherDefaultOneShotHasher,
  hashMapDefault_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher,
  hashMapDefault_U8sLocaleBuildHasherDefaultOneShotHasher,
  hashMapDefault_VecU8ResultArcCacheDataUErrorCodeBuildHasher3abkiw,
  hashMapDefault_VecU8ResultArcCollationTailoringUErrorCodeBuao08cp,
  hashMapDefault_VecU8ResultArcDateFormatSymbolsUErrorCodeBuikcvmeh,
  hashMapDefault_VecU8ResultArcListPatternsUErrorCodeBuildHasj88zhq,
  hashMapDefault_VecU8ResultArcLocaleDataUErrorCodeBuildHashe1xslcu,
  hashMapDefault_VecU8ResultArcPluralRulesUErrorCodeBuildHashaymqg4,
  hashMapDefault_VecU8ResultArcSimpleNumbersUErrorCodeBuildHa1tg8fo,
  hashMapDefault_VecU8ResultArcTimeZoneGenericNamesUErrorCode2dmpk0,
  hashMapDefault_VecU8ResultArcTimeZoneNamesUErrorCodeBuildHa2dius5,
  hashMapDefault_VecU8ResultArcVecU16UErrorCodeBuildHasherDef2aj508,
  hashMapDefault_VecU8VecRuleBuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map.ts";
import FILE_ICU_DATA_PNAMES_ICU from "./text/icu/data/pnames.icu.txt" with { type: "text" };

/** Sorted languages without a replacement, for which the aliases stay unread. */
export const KNOWN_LANGUAGES: Lasting<Bytes[]> = [
  BYTES_AF,
  BYTES_AM,
  BYTES_AR,
  BYTES_AS,
  BYTES_AZ,
  BYTES_BE,
  BYTES_BG,
  BYTES_BN,
  BYTES_BS,
  BYTES_CA,
  BYTES_CS,
  BYTES_CY,
  BYTES_DA,
  BYTES_DE,
  BYTES_EL,
  BYTES_EN,
  BYTES_ES,
  BYTES_ET,
  BYTES_EU,
  BYTES_FA,
  BYTES_FI,
  BYTES_FIL,
  BYTES_FR,
  BYTES_GA,
  BYTES_GL,
  BYTES_GU,
  BYTES_HE,
  BYTES_HI,
  BYTES_HR,
  BYTES_HU,
  BYTES_HY,
  BYTES_ID,
  BYTES_IS,
  BYTES_IT,
  BYTES_JA,
  BYTES_JV,
  BYTES_KA,
  BYTES_KK,
  BYTES_KM,
  BYTES_KN,
  BYTES_KO,
  BYTES_KY,
  BYTES_LO,
  BYTES_LT,
  BYTES_LV,
  BYTES_MK,
  BYTES_ML,
  BYTES_MN,
  BYTES_MR,
  BYTES_MS,
  BYTES_MY,
  BYTES_NB,
  BYTES_NE,
  BYTES_NL,
  BYTES_NO,
  BYTES_OR,
  BYTES_PA,
  BYTES_PL,
  BYTES_PS,
  BYTES_PT,
  BYTES_RO,
  BYTES_RU,
  BYTES_SD,
  BYTES_SI,
  BYTES_SK,
  BYTES_SL,
  BYTES_SO,
  BYTES_SQ,
  BYTES_SR,
  BYTES_SV,
  BYTES_SW,
  BYTES_TA,
  BYTES_TE,
  BYTES_TH,
  BYTES_TK,
  BYTES_TR,
  BYTES_UK,
  BYTES_UR,
  BYTES_UZ,
  BYTES_VI,
  BYTES_YUE,
  BYTES_ZH,
  BYTES_ZU,
];

export const OTHER_RULE: Rule = new Rule(
  PluralForm.Other,
  { kind: CowCStrKind.Borrowed, value: BYTES_OTHER },
  pinned(new Vec<Pinned<Relation>>()),
);

export const URESDATA_EMPTY: Bytes = zeros(8);

export const CHINESE_CACHES: Pinned<Caches> = pinned(new Caches(filled<u64>(1024, 0n), filled<u64>(1024, 0n)));

export const PROPS_VECTORS: Bytes = ((): Bytes => {
  const at = UPROPS_SCRIPT_EXTENSIONS_INDEX * 4;
  if (!(UPROPS.length - at >= 4)) unreachable();
  const at6 = load32(UPROPS, at) * 4;
  const at7 = UPROPS_ADDITIONAL_VECTORS_INDEX * 4;
  if (!(UPROPS.length - at7 >= 4)) unreachable();
  const at8 = load32(UPROPS, at7) * 4;
  const length = at6 - at8;
  const units: Bytes = cut(UPROPS, at8, at6);
  const count = Math.trunc(length / 4);
  return units.subarray(0, count * 4);
})();

export const PROPS_VECTORS_TRIE: UTrie2 = ((): UTrie2 => {
  const at = UPROPS_ADDITIONAL_VECTORS_INDEX * 4;
  if (!(UPROPS.length - at >= 4)) unreachable();
  const at6 = load32(UPROPS, at) * 4;
  const at7 = UPROPS_ADDITIONAL_TRIE_INDEX * 4;
  if (!(UPROPS.length - at7 >= 4)) unreachable();
  const at8 = load32(UPROPS, at7) * 4;
  return uTrie2OpenFromSerialized(UTrie2ValueBits.Bits16, cut(UPROPS, at8, at6))!;
})();

export const SCRIPT_EXTENSIONS: Bytes = ((): Bytes => {
  const at = UPROPS_BLOCK_TRIE_INDEX * 4;
  if (!(UPROPS.length - at >= 4)) unreachable();
  const at6 = load32(UPROPS, at) * 4;
  const at7 = UPROPS_SCRIPT_EXTENSIONS_INDEX * 4;
  if (!(UPROPS.length - at7 >= 4)) unreachable();
  const at8 = load32(UPROPS, at7) * 4;
  const length = at6 - at8;
  const units: Bytes = cut(UPROPS, at8, at6);
  const count = Math.trunc(length / 2);
  return units.subarray(0, count * 2);
})();

export const HEBREW: Lasting<[string, string, (a: Lasting<u16[]>) => boolean][]> = [
  ["{0} \xd7\x95{1}", "{0} \xd7\x95-{1}", shouldChangeToVavDash],
];

export const DANGI_CACHES: Pinned<Caches> = pinned(new Caches(filled<u64>(1024, 0n), filled<u64>(1024, 0n)));

export const LAO: WordScript = new WordScript(
  USCRIPT_LAO,
  (c: u32): boolean => {
    if ((c >= 3713 && c <= 3758) || (c >= 3804 && c <= 3805) || (c >= 3776 && c <= 3780)) return true;
    return false;
  },
  (c: u32): boolean => {
    let x: boolean;
    switch (c) {
      case 3776:
      case 3777:
      case 3778:
      case 3779:
      case 3780: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    const x2: boolean = x;
    return !x2;
  },
  false,
  4,
);

export const PNAMES: Bytes = bytesOf(afterHeader(FILE_ICU_DATA_PNAMES_ICU));

export const INCLUSIONS_FOR_SOURCE_CACHE: Lasting<(Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null)[]> = madeTimes<Gc<
  Ref<Pinned<UnicodeSet> | ThrownUErrorCode>
> | null>(17, (): Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null => null);

export const INPUT_BUFFER: [usize, usize] = [0, 0];

export const TYPE_MAP: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const BURMESE: WordScript = new WordScript(
  USCRIPT_MYANMAR,
  (c: u32): boolean => {
    if (c >= 0x1000 && c <= 4138) return true;
    return false;
  },
  (given: u32): boolean => true,
  false,
  4,
);

export const ICU_I18N_TZGNAMES_CREATE_INSTANCE_INSTANCES: Gc<Ref<HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode>> =
  new Ref<HashMapVecU8ResultArcTimeZoneGenericNamesUErrorCode>(hashMapDefault_VecU8ResultArcTimeZoneGenericNamesUErrorCode2dmpk0());

export const PROPS_TRIE: UTrie2 = ((): UTrie2 => {
  const at = UPROPS_INDEX_COUNT * 4;
  return uTrie2OpenFromSerialized(UTrie2ValueBits.Bits16, cut(UPROPS, at))!;
})();

export const CHINESE: ChnsecalSetting = new ChnsecalSetting(
  (a: number): i32 | null => {
    let result: [i32, i32] | ThrownUErrorCode;
    try {
      result = timeToDay(a + (CHINA_OFFSET as number));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    return !(result instanceof ThrownUErrorCode) ? CHINA_OFFSET : null;
  },
  CHINESE_CACHES,
  NEW_MOONS,
  CHINESE_TABLE,
);

export const VALUE_MAPS: Bytes = ((): Bytes => {
  const at = (IX_VALUE_MAPS_OFFSET + 1) * 4;
  if (!(PNAMES.length - at >= 4)) unreachable();
  const at6 = load32(PNAMES, at);
  const at7 = IX_VALUE_MAPS_OFFSET * 4;
  if (!(PNAMES.length - at7 >= 4)) unreachable();
  const at8 = load32(PNAMES, at7);
  const length = at6 - at8;
  const units: Bytes = cut(PNAMES, at8, at6);
  const count = Math.trunc(length / 4);
  return units.subarray(0, count * 4);
})();

export const BYTES_TRIES: Bytes = ((): Bytes => {
  const at = (IX_BYTE_TRIES_OFFSET + 1) * 4;
  if (!(PNAMES.length - at >= 4)) unreachable();
  const at6 = load32(PNAMES, at);
  const at7 = IX_BYTE_TRIES_OFFSET * 4;
  if (!(PNAMES.length - at7 >= 4)) unreachable();
  const at8 = load32(PNAMES, at7);
  return cut(PNAMES, at8, at6);
})();

export const KHMER: WordScript = new WordScript(
  USCRIPT_KHMER,
  (c: u32): boolean => {
    if (c >= 6016 && c <= 6067) return true;
    return false;
  },
  (c: u32): boolean => c !== 6098,
  false,
  4,
);

export const CORRECTED: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);

export const EMPTY_NOTHING: Pinned<UnicodeSet> = pinned(new UnicodeSet(new Vec<u32>(), null));

export const DANGI: ChnsecalSetting = new ChnsecalSetting(offsetInKorea, DANGI_CACHES, [], []);

export const LOCAL_OPTIONS_DEFAULT: LocalOptions = new LocalOptions(false, true);

export const BYTES_VIEW_EMPTY_I324: Bytes = listed([]);

export const BYTES_VIEW_EMPTY_U162: Bytes = listed([]);

export const BYTES_VIEW_EMPTY_U324: Bytes = listed([]);

export const BYTES_VIEW_EMPTY_U648: Bytes = listed([]);

export const BYTES_VIEW_EMPTY_U81: Bytes = listed([]);

export const TRIES: Gc<Ref<Gc<Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<[Pinned<UCPTrie>, Pinned<UCPTrie>, Pinned<UCPTrie>] | ThrownUErrorCode>
> | null>(null);

export const ICU_I18N_DATEFMT_NUMBERS_FOR_LOCALE_CACHE: Gc<Ref<HashMapVecU8ResultArcSimpleNumbersUErrorCode>> =
  new Ref<HashMapVecU8ResultArcSimpleNumbersUErrorCode>(hashMapDefault_VecU8ResultArcSimpleNumbersUErrorCodeBuildHa1tg8fo());

export const ICU_I18N_TZNAMES_CREATE_INSTANCE_INSTANCES: Gc<Ref<HashMapVecU8ResultArcTimeZoneNamesUErrorCode>> =
  new Ref<HashMapVecU8ResultArcTimeZoneNamesUErrorCode>(hashMapDefault_VecU8ResultArcTimeZoneNamesUErrorCodeBuildHa2dius5());

export const NUMBER_FLUENT_LAYOUT_DEFAULT: NumberFluentLayout = new NumberFluentLayout(-1, false, null);

export const DATA_STRING_EMPTY: Bytes = ((): Bytes => {
  const count = Math.trunc(8 / 2);
  return URESDATA_EMPTY.subarray(4, 6);
})();

/** Indexed by `c >> 4`, because block boundaries are multiples of 16. */
export const BLOCK_TRIE: Pinned<UCPTrie> = ((): Pinned<UCPTrie> => {
  const at = UPROPS_RESERVED_INDEX_8 * 4;
  if (!(UPROPS.length - at >= 4)) unreachable();
  const at6 = load32(UPROPS, at) * 4;
  const at7 = UPROPS_BLOCK_TRIE_INDEX * 4;
  if (!(UPROPS.length - at7 >= 4)) unreachable();
  const at8 = load32(UPROPS, at7) * 4;
  return ucpTrieOpen(cut(UPROPS, at8, at6))!;
})();

export const GET_PATTERNS: Gc<Ref<HashMapVecU8ResultArcVecU16UErrorCode>> = new Ref<HashMapVecU8ResultArcVecU16UErrorCode>(
  hashMapDefault_VecU8ResultArcVecU16UErrorCodeBuildHasherDef2aj508(),
);

export const SET_BY_FILTER_CACHE: Lasting<(Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null)[]> = madeTimes<Gc<
  Ref<Pinned<UnicodeSet> | ThrownUErrorCode>
> | null>(27, (): Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null => null);

export const LOCID_ROOT: Pinned<LocidFields> = LOCID_EMPTY();

export const BOGUS: Pinned<LocidFields> = pinned(
  new LocidFields(
    SUBTAG_EMPTY_11.copy(),
    SUBTAG_EMPTY_4.copy(),
    SUBTAG_EMPTY_3.copy(),
    { kind: LocidNameKind.Inline, value: pinned(new ArrayVecU830(new Uint8Array(30), 0)) },
    null,
    true,
  ),
);

export const FAST_TRIE_EMPTY_U81: FastTrieU81 = new FastTrieU81(
  BYTES_VIEW_EMPTY_U162,
  BYTES_VIEW_EMPTY_U81,
  pack1(zeros(1)),
  pack1(zeros(1)),
  0,
);

/** The default scripts of languages in a region. Sorted. */
export const REGIONAL_DEFAULT_SCRIPTS: Bytes = ((): Bytes => {
  const all =
    "az_IQ =Arab az_IR =Arab az_RU =Cyrl ha_CM =Arab ha_SD =Arab hak_TW=Hant kk_AF =Arab kk_CN =Arab kk_IR =Arab kk_MN =Arab ku_AM =Cyrl ku_AZ =Cyrl ku_GE =Cyrl ku_IQ =Arab ku_IR =Arab ku_LB =Arab ku_TM =Cyrl ky_CN =Arab lzz_GE=Geor mn_CN =Mong ms_CC =Arab nan_MO=Hant nan_TW=Hant pa_PK =Arab pi_IN =Deva pi_LK =Sinh pi_MM =Mymr pi_TH =Thai pnt_RU=Cyrl sd_IN =Deva stu_CN=Tale tg_PK =Arab ug_KZ =Cyrl ug_MN =Cyrl unr_NP=Deva uz_AF =Arab uz_CN =Cyrl yue_CN=Hans zh_AU =Hant zh_BN =Hant zh_GB =Hant zh_GF =Hant zh_HK =Hant zh_ID =Hant zh_MO =Hant zh_PA =Hant zh_PF =Hant zh_PH =Hant zh_SR =Hant zh_TH =Hant zh_TW =Hant zh_US =Hant zh_VN =Hant ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(636 / 12);
  return units.subarray(0, count * 12);
})();

export const TYPE_ALIAS: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const ULOC_EN: Pinned<Subtag11> = pinned(new Subtag11(BYTES_EN_0_0_0_0_0_0_0_0_0.slice(), 2));

export const CACHED_CACHE: Gc<Ref<HashMapVecU8ResultArcCollationTailoringUErrorCode>> =
  new Ref<HashMapVecU8ResultArcCollationTailoringUErrorCode>(hashMapDefault_VecU8ResultArcCollationTailoringUErrorCodeBuao08cp());

export const MODIFIER_COMBINING_MARK: Lasting<[u32, u32][]> = [
  [1620, 1621],
  [1624, 1624],
  [1756, 1756],
  [1763, 1763],
  [1767, 1768],
  [2250, 2251],
  [2253, 2255],
  [2259, 2259],
  [2291, 2291],
  [69364, 69364],
  [69366, 69366],
  [69369, 69369],
];

/** The locales whose parent is not found by truncation, with an index into `PARENTS`. Sorted. */
export const PARENT_LOCALES: Bytes = ((): Bytes => {
  const all =
    "az_Arab   =6 az_Cyrl   =6 bal_Latn  =6 blt_Latn  =6 bm_Nkoo   =6 bs_Cyrl   =6 byn_Latn  =6 cu_Glag   =6 dje_Arab  =6 dyo_Arab  =6 en_150    =0 en_AG     =0 en_AI     =0 en_AT     =1 en_AU     =0 en_BB     =0 en_BE     =1 en_BM     =0 en_BS     =0 en_BW     =0 en_BZ     =0 en_CC     =0 en_CH     =1 en_CK     =0 en_CM     =0 en_CX     =0 en_CY     =0 en_CZ     =1 en_DE     =1 en_DG     =0 en_DK     =1 en_DM     =0 en_Dsrt   =6 en_EE     =1 en_ER     =0 en_ES     =1 en_FI     =1 en_FJ     =0 en_FK     =0 en_FM     =0 en_FR     =1 en_GB     =0 en_GD     =0 en_GE     =1 en_GG     =0 en_GH     =0 en_GI     =0 en_GM     =0 en_GS     =0 en_GY     =0 en_HK     =0 en_HU     =1 en_ID     =0 en_IE     =0 en_IL     =0 en_IM     =0 en_IN     =0 en_IO     =0 en_IT     =1 en_JE     =0 en_JM     =0 en_KE     =0 en_KI     =0 en_KN     =0 en_KY     =0 en_LC     =0 en_LR     =0 en_LS     =0 en_LT     =1 en_LV     =1 en_MG     =0 en_MO     =0 en_MS     =0 en_MT     =0 en_MU     =0 en_MV     =0 en_MW     =0 en_MY     =0 en_NA     =0 en_NF     =0 en_NG     =0 en_NL     =1 en_NO     =1 en_NR     =0 en_NU     =0 en_NZ     =0 en_PG     =0 en_PK     =0 en_PL     =1 en_PN     =0 en_PT     =1 en_PW     =0 en_RO     =1 en_RW     =0 en_SB     =0 en_SC     =0 en_SD     =0 en_SE     =1 en_SG     =0 en_SH     =0 en_SI     =1 en_SK     =1 en_SL     =0 en_SS     =0 en_SX     =0 en_SZ     =0 en_Shaw   =6 en_TC     =0 en_TK     =0 en_TO     =0 en_TT     =0 en_TV     =0 en_TZ     =0 en_UA     =1 en_UG     =0 en_VC     =0 en_VG     =0 en_VU     =0 en_WS     =0 en_ZA     =0 en_ZM     =0 en_ZW     =0 es_AR     =3 es_BO     =3 es_BR     =3 es_BZ     =3 es_CL     =3 es_CO     =3 es_CR     =3 es_CU     =3 es_DO     =3 es_EC     =3 es_GT     =3 es_HN     =3 es_JP     =3 es_MX     =3 es_NI     =3 es_PA     =3 es_PE     =3 es_PR     =3 es_PY     =3 es_SV     =3 es_US     =3 es_UY     =3 es_VE     =3 ff_Adlm   =6 ff_Arab   =6 ha_Arab   =6 hi_Latn   =2 iu_Latn   =6 kaa_Latn  =6 kk_Arab   =6 kok_Latn  =6 ks_Deva   =6 ku_Arab   =6 kxv_Deva  =6 kxv_Orya  =6 kxv_Telu  =6 ky_Arab   =6 ky_Latn   =6 ml_Arab   =6 mn_Mong   =6 mni_Mtei  =6 ms_Arab   =6 nb        =4 nn        =4 no_NO     =4 pa_Arab   =6 pt_AO     =5 pt_CH     =5 pt_CV     =5 pt_FR     =5 pt_GQ     =5 pt_GW     =5 pt_LU     =5 pt_MO     =5 pt_MZ     =5 pt_ST     =5 pt_TL     =5 sat_Deva  =6 sd_Deva   =6 sd_Khoj   =6 sd_Sind   =6 shi_Latn  =6 so_Arab   =6 sr_Latn   =6 suz_Sunu  =6 sw_Arab   =6 tg_Arab   =6 ug_Cyrl   =6 uz_Arab   =6 uz_Cyrl   =6 vai_Latn  =6 wo_Arab   =6 yo_Arab   =6 yue_Hans  =6 zh_Hant   =6 zh_Hant_MO=7 ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(2574 / 13);
  return units.subarray(0, count * 13);
})();

export const LOAD_PATTERNS_PATTERNS: Bytes = bytesOf("localeDisplayPattern");

export const US: Pinned<Subtag3> = pinned(new Subtag3(BYTES_US_0.slice(), 2));

export const BINARY_PROPERTY_SET_CACHE: Lasting<(Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null)[]> = madeTimes<Gc<
  Ref<Pinned<UnicodeSet> | ThrownUErrorCode>
> | null>(76, (): Gc<Ref<Pinned<UnicodeSet> | ThrownUErrorCode>> | null => null);

export const POSSIBLE_WORD_EMPTY: Pinned<PossibleWord> = pinned(
  new PossibleWord(new Array<[i32, boolean]>(20).fill([0, false]), 0, 0, -1, 0, 0),
);

export const NFKC: Pinned<Loaded> = pinned(new Loaded(null, null));

export const JAPANESE_ERAS_RULES: Gc<Ref<Gc<Ref<EraRules | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<EraRules | ThrownUErrorCode>
> | null>(null);

export const NFC: Pinned<Normalizer2Impl> = ((): Pinned<Normalizer2Impl> => {
  const indexes: Lasting<u32[]> = filled<u32>(21, 0);
  let i: usize = 0 as usize;
  while (i < IX_COUNT) {
    const length = NFC_BYTES.length;
    const count = Math.trunc(length / 4);
    indexes[i] = load32(NFC_BYTES, i * 4);
    i++;
  }
  const at = indexes[IX_EXTRA_DATA_OFFSET];
  const trie = cut(NFC_BYTES, 0, at);
  const extraData = cut(NFC_BYTES, at);
  const trie2 = trie;
  const extraData2 = extraData;
  const at6 = indexes[IX_NORM_TRIE_OFFSET];
  const trie3: Bytes = cut(trie2, at6);
  return normalizer2ImplInit(indexes, trie3, extraData2)!;
})();

export const GET_NFD_INSTANCE_INSTANCE: Normalizer2 = new Normalizer2(NFC, UNormalization2Mode.Decompose);

export const IANA_MAP: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const LOAD_INSTALLED: Gc<Ref<Gc<Ref<AvailableLocales | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<AvailableLocales | ThrownUErrorCode>
> | null>(null);

export const GET_AVAILABLE_NAMES_NAMES: Gc<Ref<Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode | null>> = new Ref<
  Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode | null
>(null);

export const NFKC_CF: Gc<Ref<Gc<Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<Normalizer2Impl> | ThrownUErrorCode>
> | null>(null);

export const HAS_SINGLE_ZONE: Pinned<HashMapOptionU8s2Bool> = pinned(hashMapDefault_OptionU8s2BoolBuildHasherDefaultOneShotHasher());

export const PRIMARY_ZONES: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const SHARED_CACHE: Gc<Ref<HashMapVecU8ResultArcDateFormatSymbolsUErrorCode>> =
  new Ref<HashMapVecU8ResultArcDateFormatSymbolsUErrorCode>(hashMapDefault_VecU8ResultArcDateFormatSymbolsUErrorCodeBuikcvmeh());

export const URESBUND_CACHE: Pinned<HashMapCacheKeyUResourceDataEntry> = pinned(
  hashMapDefault_CacheKeyUResourceDataEntryBuildHasherDefault30vkqa(),
);

export const ALIASED_STYLE_PREFIX: Bytes = bytesOf("listPattern/");

/** Set before a bundle that may come from a file enters the cache. */
export const MAY_HAVE_FILES: Gc<Ref<boolean>> = new Ref<boolean>(false);

export const CHECK_NUMBERING_SYSTEMS_KEY: Bytes = bytesOf("numbers=");

export const PERIODS: Pinned<HashMapU16sMetaZonePeriods> = pinned(hashMapDefault_U16sMetaZonePeriodsBuildHasherDefaultOneShotHasher());

export const LOOK_UP_REGIONS: Gc<Ref<Gc<Ref<Pinned<Regions> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<Regions> | ThrownUErrorCode>
> | null>(null);

export const MESSAGEPATTERN_OTHER: Lasting<u16[]> = ((): Lasting<u16[]> => {
  const parts: [u16, u16, u16, u16, u16] = fromLatin1_5(BYTES_OTHER);
  return [parts[0], parts[1], parts[2], parts[3], parts[4]];
})();

export const U_NO_NUMERIC_VALUE: number = -123456789;

export const ALIAS_PREFIX: Bytes = bytesOf("/LOCALE/calendar/");

export const GREGORIAN: Bytes = bytesOf("gregorian");

export const METAZONE_INFO: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const VARIANT: Bytes = bytesOf("%variant");

export const NAMES_NAMES: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const FFFE: FastChar = { kind: FastCharKind.Other, value: MERGE_WEIGHT };

export const FFFF: FastChar = { kind: FastCharKind.Other, value: COLLATIONFASTLATIN_MAX_SHORT | COMMON_SEC | LOWER_CASE | COMMON_TER };

export const UNIT_EXTRAS: Gc<Ref<Gc<Ref<UnitExtras | ThrownUErrorCode>> | null>> = new Ref<Gc<Ref<UnitExtras | ThrownUErrorCode>> | null>(
  null,
);

export const ZONES: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const REGION_AT_REGIONS: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

/** Keyed by "locale:style". */
export const CREATE_INSTANCE_PATTERNS: Gc<Ref<HashMapVecU8ResultArcListPatternsUErrorCode>> =
  new Ref<HashMapVecU8ResultArcListPatternsUErrorCode>(hashMapDefault_VecU8ResultArcListPatternsUErrorCodeBuildHasj88zhq());

export const REMEMBER_MISSING_ROOM: Gc<Ref<u32>> = new Ref<u32>(0x400);

export const MAP_TIMEZONES: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const DATA_DATA: Gc<Ref<Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null>> = new Ref<Gc<Ref<KeyTypeData | ThrownUErrorCode>> | null>(
  null,
);

export const WEEK_DATA_DEFAULT: WeekData = new WeekData(UCAL_SUNDAY, 1, UCAL_SATURDAY, UCAL_SUNDAY, true, true);

export const LOAD_RULE_RULES: Gc<Ref<Pinned<UResourceBundle> | null>> = new Ref<Pinned<UResourceBundle> | null>(null);

export const NEW_CACHE: Gc<Ref<HashMapVecU8ResultArcCacheDataUErrorCode>> = new Ref<HashMapVecU8ResultArcCacheDataUErrorCode>(
  hashMapDefault_VecU8ResultArcCacheDataUErrorCodeBuildHasher3abkiw(),
);

export const CALENDAR_TYPE_FROM_PATH_PREFIX: Bytes = bytesOf("/LOCALE/calendar/");

export const CALENDAR_TYPE_FROM_PATH_SUFFIX: Bytes = bytesOf("/intervalFormats");

export const SINGLETON: Gc<Ref<Gc<Ref<Pinned<LikelySubtags> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<LikelySubtags> | ThrownUErrorCode>
> | null>(null);

export const ICU_I18N_CALENDAR_FOR_LOCALE_CACHE: Gc<Ref<HashMapVecU8ResultArcLocaleDataUErrorCode>> =
  new Ref<HashMapVecU8ResultArcLocaleDataUErrorCode>(hashMapDefault_VecU8ResultArcLocaleDataUErrorCodeBuildHashe1xslcu());

export const SINGLETON_DATA: Gc<Ref<Gc<Ref<Pinned<AliasData> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<AliasData> | ThrownUErrorCode>
> | null>(null);

export const ALL: Gc<Ref<Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<Vec<u32>> | ThrownUErrorCode>
> | null>(null);

export const CALENDAR_DATE_FIELDS: Lasting<CalendarField[]> = [
  CalendarField.Era,
  CalendarField.Year,
  CalendarField.Month,
  CalendarField.Date,
  CalendarField.DayOfYear,
  CalendarField.ExtendedYear,
];

export const PARSED: Pinned<HashMapVecU8VecRule> = pinned(hashMapDefault_VecU8VecRuleBuildHasherDefaultOneShotHasher());

export const CANONICAL: Gc<Ref<Gc<Ref<Pinned<Vec<u32>> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<Vec<u32>> | ThrownUErrorCode>
> | null>(null);

export const U_CHAR_FROM_NAME_NAMES: Gc<Ref<Gc<Ref<Pinned<CharNames> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<CharNames> | ThrownUErrorCode>
> | null>(null);

export const ORDINALS: Bytes = bytesOf("locales_ordinals");

export const CARDINAL_CACHE: Gc<Ref<HashMapVecU8ResultArcPluralRulesUErrorCode>> = new Ref<HashMapVecU8ResultArcPluralRulesUErrorCode>(
  hashMapDefault_VecU8ResultArcPluralRulesUErrorCodeBuildHashaymqg4(),
);

export const I_DOT: Bytes = listed([(105 >>> 0) & 255, (105 >>> 8) & 255, (775 >>> 0) & 255, (775 >>> 8) & 255]);

export const J_DOT: Bytes = listed([(106 >>> 0) & 255, (106 >>> 8) & 255, (775 >>> 0) & 255, (775 >>> 8) & 255]);

export const I_OGONEK_DOT: Bytes = listed([(303 >>> 0) & 255, (303 >>> 8) & 255, (775 >>> 0) & 255, (775 >>> 8) & 255]);

export const I_DOT_GRAVE: Bytes = listed([
  (105 >>> 0) & 255,
  (105 >>> 8) & 255,
  (775 >>> 0) & 255,
  (775 >>> 8) & 255,
  (0x300 >>> 0) & 255,
  (0x300 >>> 8) & 255,
]);

export const I_DOT_ACUTE: Bytes = listed([
  (105 >>> 0) & 255,
  (105 >>> 8) & 255,
  (775 >>> 0) & 255,
  (775 >>> 8) & 255,
  (769 >>> 0) & 255,
  (769 >>> 8) & 255,
]);

export const I_DOT_TILDE: Bytes = listed([
  (105 >>> 0) & 255,
  (105 >>> 8) & 255,
  (775 >>> 0) & 255,
  (775 >>> 8) & 255,
  (771 >>> 0) & 255,
  (771 >>> 8) & 255,
]);

export const ECH_VEW_TITLE: Bytes = listed([(1333 >>> 0) & 255, (1333 >>> 8) & 255, (1406 >>> 0) & 255, (1406 >>> 8) & 255]);

export const ECH_YIWN_UPPER: Bytes = listed([(1333 >>> 0) & 255, (1333 >>> 8) & 255, (1362 >>> 0) & 255, (1362 >>> 8) & 255]);

export const ECH_YIWN_TITLE: Bytes = listed([(1333 >>> 0) & 255, (1333 >>> 8) & 255, (1410 >>> 0) & 255, (1410 >>> 8) & 255]);

export const JAPANESE_ERAS___Z: Bytes = zStrFromBuf(BYTES_ICU__ENABLE__TENTATIVE__ERA_0, wrappingSub(25, 1));

export const UPRV_GET_DEFAULT_LOCALE_ID___Z: Bytes = zStrFromBuf(BYTES_LC__ALL_0, wrappingSub(7, 1));

export const UPRV_GET_DEFAULT_LOCALE_ID___Z_1: Bytes = zStrFromBuf(BYTES_LC__MESSAGES_0, wrappingSub(12, 1));

export const UPRV_GET_DEFAULT_LOCALE_ID___Z_2: Bytes = zStrFromBuf(BYTES_LANG_0, wrappingSub(5, 1));

export const DEFAULT_LOCALE: Gc<Ref<Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null>> = new Ref<Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null>(
  null,
);

export const EN_US_POSIX: LocidStorage = {
  kind: LocidStorageKind.Constant,
  value: pinned(
    new LocidFields(
      ULOC_EN.copy(),
      SUBTAG_EMPTY_4.copy(),
      US.copy(),
      {
        kind: LocidNameKind.Inline,
        value: pinned(new ArrayVecU830(BYTES_EN__US__POSIX_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0.slice(), 11)),
      },
      6,
      false,
    ),
  ),
};

export const BY_NAME: Pinned<HashMapU8sLocale> = pinned(hashMapDefault_U8sLocaleBuildHasherDefaultOneShotHasher());

export const TYPES: [[Bytes, StyleType], [Bytes, StyleType], [Bytes, StyleType], [Bytes, StyleType]] = [
  [BYTES_CHOICE, StyleType.Choice],
  [BYTES_PLURAL, StyleType.Plural],
  [BYTES_SELECT, StyleType.Select],
  [BYTES_SELECTORDINAL, StyleType.Plural],
];

export const DEFAULTS: Lasting<u16[]> = fromLatin1_38(BYTES_F0F1F2F3F4F5F6F7F8F9F10F11F12F);
