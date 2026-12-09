// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables-4.ts";
import { load32 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { madeTimes, pinned } from "../rust/vec.ts";
import { saturatingAddU32 } from "../rust/integers.ts";
import { afterHeader } from "../rust/icu.ts";
import {
  UBIDI_IX_JG_LIMIT,
  UBIDI_IX_JG_LIMIT2,
  UBIDI_IX_JG_START,
  UBIDI_IX_JG_START2,
  UBIDI_IX_MIRROR_LENGTH,
  UBIDI_IX_TOP,
  UBIDI_IX_TRIE_SIZE,
} from "./constants-2.ts";
import {
  UCOL_ALTERNATE_HANDLING,
  UCOL_CASE_FIRST,
  UCOL_CASE_LEVEL,
  UCOL_FRENCH_COLLATION,
  UCOL_IDENTICAL,
  UCOL_LOWER_FIRST,
  UCOL_NON_IGNORABLE,
  UCOL_NORMALIZATION_MODE,
  UCOL_NUMERIC_COLLATION,
  UCOL_OFF,
  UCOL_ON,
  UCOL_PRIMARY,
  UCOL_QUATERNARY,
  UCOL_SECONDARY,
  UCOL_SHIFTED,
  UCOL_STRENGTH,
  UCOL_TERTIARY,
  UCOL_UPPER_FIRST,
  USCRIPT_THAI,
} from "./constants-3.ts";
import { CollationTailoring } from "./records-2.ts";
import { FastTrieU81 } from "./records-3.ts";
import type { Engine } from "./records-3.ts";
import { Grouper, HashMapU16sOptionU16s, HashMapU8sOptionDayPeriodRules } from "./records-4.ts";
import { PackedStrs1576, PackedStrs16166, PackedStrs33142 } from "./records-7.ts";
import { PackedStrs51772, ReldatefmtStyle } from "./records-8.ts";
import {
  Subtag11,
  Subtag15,
  Subtag156,
  Subtag24,
  Subtag3,
  Subtag4,
  Subtag8,
  Subtag96,
  UTrie2,
  UTrie2ValueBits,
  UlocKeytypeNames,
} from "./records-10.ts";
import type { UlocKeytypeName } from "./records-10.ts";
import { ThrownUErrorCode, WordScript } from "./records-11.ts";
import {
  BYTES_2B_H_3A_MM_3B_2D_H_3A_MM,
  BYTES_2D_NARROW,
  BYTES_2D_SHORT,
  BYTES_ANIMATE,
  BYTES_ART___LOJBAN,
  BYTES_COLALTERNATE,
  BYTES_COLBACKWARDS,
  BYTES_COLCASEFIRST,
  BYTES_COLCASELEVEL,
  BYTES_COLNORMALIZATION,
  BYTES_COLNUMERIC,
  BYTES_COLSTRENGTH,
  BYTES_COMMON,
  BYTES_ETC_2F_UNKNOWN,
  BYTES_FEMININE,
  BYTES_GAN,
  BYTES_HAK,
  BYTES_HSN,
  BYTES_HY,
  BYTES_HYW,
  BYTES_HY___AREVELA,
  BYTES_HY___AREVMDA,
  BYTES_IDENTICAL,
  BYTES_INANIMATE,
  BYTES_JBO,
} from "./literals.ts";
import {
  BYTES_LOWER,
  BYTES_MASCULINE,
  BYTES_META_3A,
  BYTES_NAN,
  BYTES_NEUTER,
  BYTES_NO,
  BYTES_NON_2D_IGNORABLE,
  BYTES_PERSONAL,
  BYTES_PRIMARY,
  BYTES_QUATERNARY,
  BYTES_SECONDARY,
  BYTES_SHIFTED,
  BYTES_TERTIARY,
  BYTES_UPPER,
  BYTES_WUU,
  BYTES_YES,
  BYTES_YMMDD_20_HH_3A_MM_20_A,
  BYTES_YUE,
  BYTES_ZH,
  BYTES_ZH__GAN,
} from "./literals-2.ts";
import { BYTES_ZH__MIN__NAN, BYTES_ZH__WUU, BYTES_ZH__YUE, BYTES_ZH___GUOYU, BYTES_ZH___HAKKA, BYTES_ZH___XIANG } from "./literals-3.ts";
import { fromLatin1_11, fromLatin1_13, fromLatin1_5 } from "./icu-common-utf16.ts";
import { bytesViewTryFromOffset_U324 } from "./icu-common-bytes.ts";
import { shouldChangeToE, shouldChangeToU } from "./icu-i18n-listformatter.ts";
import { uTrie2OpenFromSerialized } from "./icu-common-utrie2.ts";
import { hashMapDefault_U16sOptionU16sBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import FILE_ICU_DATA_UPROPS_ICU from "./text/icu/data/uprops.icu.txt" with { type: "text" };
import FILE_ICU_DATA_UBIDI_ICU from "./text/icu/data/ubidi.icu.txt" with { type: "text" };

export const CONSTANT_NAMES: Pinned<PackedStrs16166> = ((): Pinned<PackedStrs16166> => {
  let end: u16 = 0;
  end = (end + ("ft_to_m".length & 0xffff)) & 0xffff;
  const x = end;
  end = (end + ("PI".length & 0xffff)) & 0xffff;
  const x2 = end;
  end = (end + ("gravity".length & 0xffff)) & 0xffff;
  const x3 = end;
  end = (end + ("G".length & 0xffff)) & 0xffff;
  const x4 = end;
  end = (end + ("gal_imp_to_m3".length & 0xffff)) & 0xffff;
  const x5 = end;
  end = (end + ("lb_to_kg".length & 0xffff)) & 0xffff;
  const x6 = end;
  end = (end + ("glucose_molar_mass".length & 0xffff)) & 0xffff;
  const x7 = end;
  end = (end + ("item_per_mole".length & 0xffff)) & 0xffff;
  const x8 = end;
  end = (end + ("meters_per_AU".length & 0xffff)) & 0xffff;
  const x9 = end;
  end = (end + ("sec_per_julian_year".length & 0xffff)) & 0xffff;
  const x10 = end;
  end = (end + ("speed_of_light_meters_per_second".length & 0xffff)) & 0xffff;
  const x11 = end;
  end = (end + ("sho_to_m3".length & 0xffff)) & 0xffff;
  const x12 = end;
  end = (end + ("tsubo_to_m2".length & 0xffff)) & 0xffff;
  const x13 = end;
  end = (end + ("shaku_to_m".length & 0xffff)) & 0xffff;
  const x14 = end;
  end = (end + ("AMU".length & 0xffff)) & 0xffff;
  const x15 = end;
  const all =
    "ft_to_mPIgravityGgal_imp_to_m3lb_to_kgglucose_molar_massitem_per_molemeters_per_AUsec_per_julian_yearspeed_of_light_meters_per_secondsho_to_m3tsubo_to_m2shaku_to_mAMU";
  if (!(166 >= 166)) unreachable();
  return pinned(
    new PackedStrs16166([0, x, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15], bytesOf(all.slice(0, 166)).slice()),
  );
})();

/** The keys of the units in the tables of the `unit` bundles. Five quotients have names of their own. */
export const MEASUNIT_KEYS: Pinned<PackedStrs51772> = ((): Pinned<PackedStrs51772> => {
  let end: u16 = 0;
  end = (end + ("angle/degree".length & 0xffff)) & 0xffff;
  const x = end;
  end = (end + ("area/acre".length & 0xffff)) & 0xffff;
  const x2 = end;
  end = (end + ("area/hectare".length & 0xffff)) & 0xffff;
  const x3 = end;
  end = (end + ("concentr/percent".length & 0xffff)) & 0xffff;
  const x4 = end;
  end = (end + ("consumption/liter-per-kilometer".length & 0xffff)) & 0xffff;
  const x5 = end;
  end = (end + ("consumption/mile-per-gallon".length & 0xffff)) & 0xffff;
  const x6 = end;
  end = (end + ("digital/bit".length & 0xffff)) & 0xffff;
  const x7 = end;
  end = (end + ("digital/byte".length & 0xffff)) & 0xffff;
  const x8 = end;
  end = (end + ("digital/gigabit".length & 0xffff)) & 0xffff;
  const x9 = end;
  end = (end + ("digital/gigabyte".length & 0xffff)) & 0xffff;
  const x10 = end;
  end = (end + ("digital/kilobit".length & 0xffff)) & 0xffff;
  const x11 = end;
  end = (end + ("digital/kilobyte".length & 0xffff)) & 0xffff;
  const x12 = end;
  end = (end + ("digital/megabit".length & 0xffff)) & 0xffff;
  const x13 = end;
  end = (end + ("digital/megabyte".length & 0xffff)) & 0xffff;
  const x14 = end;
  end = (end + ("digital/petabyte".length & 0xffff)) & 0xffff;
  const x15 = end;
  end = (end + ("digital/terabit".length & 0xffff)) & 0xffff;
  const x16 = end;
  end = (end + ("digital/terabyte".length & 0xffff)) & 0xffff;
  const x17 = end;
  end = (end + ("duration/day".length & 0xffff)) & 0xffff;
  const x18 = end;
  end = (end + ("duration/hour".length & 0xffff)) & 0xffff;
  const x19 = end;
  end = (end + ("duration/microsecond".length & 0xffff)) & 0xffff;
  const x20 = end;
  end = (end + ("duration/millisecond".length & 0xffff)) & 0xffff;
  const x21 = end;
  end = (end + ("duration/minute".length & 0xffff)) & 0xffff;
  const x22 = end;
  end = (end + ("duration/month".length & 0xffff)) & 0xffff;
  const x23 = end;
  end = (end + ("duration/nanosecond".length & 0xffff)) & 0xffff;
  const x24 = end;
  end = (end + ("duration/second".length & 0xffff)) & 0xffff;
  const x25 = end;
  end = (end + ("duration/week".length & 0xffff)) & 0xffff;
  const x26 = end;
  end = (end + ("duration/year".length & 0xffff)) & 0xffff;
  const x27 = end;
  end = (end + ("length/centimeter".length & 0xffff)) & 0xffff;
  const x28 = end;
  end = (end + ("length/foot".length & 0xffff)) & 0xffff;
  const x29 = end;
  end = (end + ("length/inch".length & 0xffff)) & 0xffff;
  const x30 = end;
  end = (end + ("length/kilometer".length & 0xffff)) & 0xffff;
  const x31 = end;
  end = (end + ("length/meter".length & 0xffff)) & 0xffff;
  const x32 = end;
  end = (end + ("length/mile".length & 0xffff)) & 0xffff;
  const x33 = end;
  end = (end + ("length/mile-scandinavian".length & 0xffff)) & 0xffff;
  const x34 = end;
  end = (end + ("length/millimeter".length & 0xffff)) & 0xffff;
  const x35 = end;
  end = (end + ("length/yard".length & 0xffff)) & 0xffff;
  const x36 = end;
  end = (end + ("mass/gram".length & 0xffff)) & 0xffff;
  const x37 = end;
  end = (end + ("mass/kilogram".length & 0xffff)) & 0xffff;
  const x38 = end;
  end = (end + ("mass/ounce".length & 0xffff)) & 0xffff;
  const x39 = end;
  end = (end + ("mass/pound".length & 0xffff)) & 0xffff;
  const x40 = end;
  end = (end + ("mass/stone".length & 0xffff)) & 0xffff;
  const x41 = end;
  end = (end + ("speed/kilometer-per-hour".length & 0xffff)) & 0xffff;
  const x42 = end;
  end = (end + ("speed/meter-per-second".length & 0xffff)) & 0xffff;
  const x43 = end;
  end = (end + ("speed/mile-per-hour".length & 0xffff)) & 0xffff;
  const x44 = end;
  end = (end + ("temperature/celsius".length & 0xffff)) & 0xffff;
  const x45 = end;
  end = (end + ("temperature/fahrenheit".length & 0xffff)) & 0xffff;
  const x46 = end;
  end = (end + ("volume/fluid-ounce".length & 0xffff)) & 0xffff;
  const x47 = end;
  end = (end + ("volume/gallon".length & 0xffff)) & 0xffff;
  const x48 = end;
  end = (end + ("volume/liter".length & 0xffff)) & 0xffff;
  const x49 = end;
  end = (end + ("volume/milliliter".length & 0xffff)) & 0xffff;
  const x50 = end;
  const all =
    "angle/degreearea/acrearea/hectareconcentr/percentconsumption/liter-per-kilometerconsumption/mile-per-gallondigital/bitdigital/bytedigital/gigabitdigital/gigabytedigital/kilobitdigital/kilobytedigital/megabitdigital/megabytedigital/petabytedigital/terabitdigital/terabyteduration/dayduration/hourduration/microsecondduration/millisecondduration/minuteduration/monthduration/nanosecondduration/secondduration/weekduration/yearlength/centimeterlength/footlength/inchlength/kilometerlength/meterlength/milelength/mile-scandinavianlength/millimeterlength/yardmass/grammass/kilogrammass/ouncemass/poundmass/stonespeed/kilometer-per-hourspeed/meter-per-secondspeed/mile-per-hourtemperature/celsiustemperature/fahrenheitvolume/fluid-ouncevolume/gallonvolume/litervolume/milliliter";
  if (!(772 >= 772)) unreachable();
  return pinned(
    new PackedStrs51772(
      [
        0,
        x,
        x2,
        x3,
        x4,
        x5,
        x6,
        x7,
        x8,
        x9,
        x10,
        x11,
        x12,
        x13,
        x14,
        x15,
        x16,
        x17,
        x18,
        x19,
        x20,
        x21,
        x22,
        x23,
        x24,
        x25,
        x26,
        x27,
        x28,
        x29,
        x30,
        x31,
        x32,
        x33,
        x34,
        x35,
        x36,
        x37,
        x38,
        x39,
        x40,
        x41,
        x42,
        x43,
        x44,
        x45,
        x46,
        x47,
        x48,
        x49,
        x50,
      ],
      bytesOf(all.slice(0, 772)).slice(),
    ),
  );
})();

export const NUMBERING_SYSTEM_RULES: Bytes = bytesOf("NumberingSystemRules");

export const POSIX_KEY: Bytes = bytesOf("va");

/** Power prefixes, starting at 2. */
export const POWERS: Pinned<PackedStrs1576> = ((): Pinned<PackedStrs1576> => {
  let end: u16 = 0;
  end = (end + ("pow2-".length & 0xffff)) & 0xffff;
  const x = end;
  end = (end + ("pow3-".length & 0xffff)) & 0xffff;
  const x2 = end;
  end = (end + ("pow4-".length & 0xffff)) & 0xffff;
  const x3 = end;
  end = (end + ("pow5-".length & 0xffff)) & 0xffff;
  const x4 = end;
  end = (end + ("pow6-".length & 0xffff)) & 0xffff;
  const x5 = end;
  end = (end + ("pow7-".length & 0xffff)) & 0xffff;
  const x6 = end;
  end = (end + ("pow8-".length & 0xffff)) & 0xffff;
  const x7 = end;
  end = (end + ("pow9-".length & 0xffff)) & 0xffff;
  const x8 = end;
  end = (end + ("pow10-".length & 0xffff)) & 0xffff;
  const x9 = end;
  end = (end + ("pow11-".length & 0xffff)) & 0xffff;
  const x10 = end;
  end = (end + ("pow12-".length & 0xffff)) & 0xffff;
  const x11 = end;
  end = (end + ("pow13-".length & 0xffff)) & 0xffff;
  const x12 = end;
  end = (end + ("pow14-".length & 0xffff)) & 0xffff;
  const x13 = end;
  end = (end + ("pow15-".length & 0xffff)) & 0xffff;
  const x14 = end;
  const all = "pow2-pow3-pow4-pow5-pow6-pow7-pow8-pow9-pow10-pow11-pow12-pow13-pow14-pow15-";
  if (!(76 >= 76)) unreachable();
  return pinned(new PackedStrs1576([0, x, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14], bytesOf(all.slice(0, 76)).slice()));
})();

export const PREFIX_NAMES: Pinned<PackedStrs33142> = ((): Pinned<PackedStrs33142> => {
  let end: u16 = 0;
  end = (end + ("quetta".length & 0xffff)) & 0xffff;
  const x = end;
  end = (end + ("ronna".length & 0xffff)) & 0xffff;
  const x2 = end;
  end = (end + ("yotta".length & 0xffff)) & 0xffff;
  const x3 = end;
  end = (end + ("zetta".length & 0xffff)) & 0xffff;
  const x4 = end;
  end = (end + ("exa".length & 0xffff)) & 0xffff;
  const x5 = end;
  end = (end + ("peta".length & 0xffff)) & 0xffff;
  const x6 = end;
  end = (end + ("tera".length & 0xffff)) & 0xffff;
  const x7 = end;
  end = (end + ("giga".length & 0xffff)) & 0xffff;
  const x8 = end;
  end = (end + ("mega".length & 0xffff)) & 0xffff;
  const x9 = end;
  end = (end + ("kilo".length & 0xffff)) & 0xffff;
  const x10 = end;
  end = (end + ("hecto".length & 0xffff)) & 0xffff;
  const x11 = end;
  end = (end + ("deka".length & 0xffff)) & 0xffff;
  const x12 = end;
  end = (end + ("deci".length & 0xffff)) & 0xffff;
  const x13 = end;
  end = (end + ("centi".length & 0xffff)) & 0xffff;
  const x14 = end;
  end = (end + ("milli".length & 0xffff)) & 0xffff;
  const x15 = end;
  end = (end + ("micro".length & 0xffff)) & 0xffff;
  const x16 = end;
  end = (end + ("nano".length & 0xffff)) & 0xffff;
  const x17 = end;
  end = (end + ("pico".length & 0xffff)) & 0xffff;
  const x18 = end;
  end = (end + ("femto".length & 0xffff)) & 0xffff;
  const x19 = end;
  end = (end + ("atto".length & 0xffff)) & 0xffff;
  const x20 = end;
  end = (end + ("zepto".length & 0xffff)) & 0xffff;
  const x21 = end;
  end = (end + ("yocto".length & 0xffff)) & 0xffff;
  const x22 = end;
  end = (end + ("ronto".length & 0xffff)) & 0xffff;
  const x23 = end;
  end = (end + ("quecto".length & 0xffff)) & 0xffff;
  const x24 = end;
  end = (end + ("yobi".length & 0xffff)) & 0xffff;
  const x25 = end;
  end = (end + ("zebi".length & 0xffff)) & 0xffff;
  const x26 = end;
  end = (end + ("exbi".length & 0xffff)) & 0xffff;
  const x27 = end;
  end = (end + ("pebi".length & 0xffff)) & 0xffff;
  const x28 = end;
  end = (end + ("tebi".length & 0xffff)) & 0xffff;
  const x29 = end;
  end = (end + ("gibi".length & 0xffff)) & 0xffff;
  const x30 = end;
  end = (end + ("mebi".length & 0xffff)) & 0xffff;
  const x31 = end;
  end = (end + ("kibi".length & 0xffff)) & 0xffff;
  const x32 = end;
  const all =
    "quettaronnayottazettaexapetateragigamegakilohectodekadecicentimillimicronanopicofemtoattozeptoyoctorontoquectoyobizebiexbipebitebigibimebikibi";
  if (!(142 >= 142)) unreachable();
  return pinned(
    new PackedStrs33142(
      [
        0,
        x,
        x2,
        x3,
        x4,
        x5,
        x6,
        x7,
        x8,
        x9,
        x10,
        x11,
        x12,
        x13,
        x14,
        x15,
        x16,
        x17,
        x18,
        x19,
        x20,
        x21,
        x22,
        x23,
        x24,
        x25,
        x26,
        x27,
        x28,
        x29,
        x30,
        x31,
        x32,
      ],
      bytesOf(all.slice(0, 142)).slice(),
    ),
  );
})();

/** Sorted. */
export const DEPRECATEDREGIONS: Bytes = ((): Bytes => {
  const all = "BU=MM DD=DE FX=FR TP=TL YD=YE ZR=CD ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(36 / 6);
  return units.subarray(0, count * 6);
})();

export const POSIX_VALUE: Bytes = bytesOf("posix");

export const COLL_ATTRIBUTES: Lasting<[Bytes, i32][]> = [
  [BYTES_COLSTRENGTH, UCOL_STRENGTH],
  [BYTES_COLBACKWARDS, UCOL_FRENCH_COLLATION],
  [BYTES_COLCASELEVEL, UCOL_CASE_LEVEL],
  [BYTES_COLCASEFIRST, UCOL_CASE_FIRST],
  [BYTES_COLALTERNATE, UCOL_ALTERNATE_HANDLING],
  [BYTES_COLNORMALIZATION, UCOL_NORMALIZATION_MODE],
  [BYTES_COLNUMERIC, UCOL_NUMERIC_COLLATION],
];

export const LOCALE_ATTRIBUTE_KEY: Bytes = bytesOf("attribute");

export const UNKNOWN_ZONE_ID: Lasting<u16[]> = fromLatin1_11(BYTES_ETC_2F_UNKNOWN);

export const LEGACY: (a: UlocKeytypeNames) => UlocKeytypeName = (names: UlocKeytypeNames): UlocKeytypeName => names.legacy;

export const PRIVUSE_VARIANT_PREFIX: Bytes = bytesOf("lvariant");

export const TRIE_TRIE: Gc<Ref<Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null>> = new Ref<Gc<Ref<FastTrieU81 | ThrownUErrorCode>> | null>(
  null,
);

export const UBIDI: Bytes = bytesOf(afterHeader(FILE_ICU_DATA_UBIDI_ICU));

export const BCP: (a: UlocKeytypeNames) => UlocKeytypeName = (names: UlocKeytypeNames): UlocKeytypeName => names.bcp;

export const GROUPER_OFF: Grouper = new Grouper(-1, -1, -2);

export const NO_CURRENCY: [u16, u16, u16] = [88, 88, 88];

export const ROOT_LOCALE_NAME: Bytes = bytesOf("root");

export const GROUPER_MIN2: Grouper = new Grouper(-2, -2, -3);

export const MZ_PREFIX: [u16, u16, u16, u16, u16] = fromLatin1_5(BYTES_META_3A);

export const DAYS_BEFORE: Lasting<i16[]> = [
  0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335,
];

export const GROUPER_AUTO: Grouper = new Grouper(-2, -2, -2);

/** The keys are the shared copies of IDs. A value is the canonical ID, once it is known. */
export const IDS: Pinned<HashMapU16sOptionU16s> = pinned(hashMapDefault_U16sOptionU16sBuildHasherDefaultOneShotHasher());

export const POOL: Bytes = bytesOf("pool");

export const GROUPER_ON_ALIGNED: Grouper = new Grouper(-4, -4, 1);

export const IS_VALID: Gc<Ref<boolean | null>> = new Ref<boolean | null>(null);

export const SUFFIXES: [[Bytes, ReldatefmtStyle], [Bytes, ReldatefmtStyle]] = [
  [BYTES_2D_NARROW, ReldatefmtStyle.Narrow],
  [BYTES_2D_SHORT, ReldatefmtStyle.Short],
];

export const MONTH_LENGTH: Lasting<i8[]> = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const UBIDI_PROPS_TRIE: UTrie2 = ((): UTrie2 => {
  const at = UBIDI_IX_TOP * 4;
  return uTrie2OpenFromSerialized(UTrie2ValueBits.Bits16, cut(UBIDI, at))!;
})();

export const ATTRIBUTE_VALUES: Lasting<[Bytes, i32][]> = [
  [BYTES_PRIMARY, UCOL_PRIMARY],
  [BYTES_SECONDARY, UCOL_SECONDARY],
  [BYTES_TERTIARY, UCOL_TERTIARY],
  [BYTES_QUATERNARY, UCOL_QUATERNARY],
  [BYTES_IDENTICAL, UCOL_IDENTICAL],
  [BYTES_NO, UCOL_OFF],
  [BYTES_YES, UCOL_ON],
  [BYTES_SHIFTED, UCOL_SHIFTED],
  [BYTES_NON_2D_IGNORABLE, UCOL_NON_IGNORABLE],
  [BYTES_LOWER, UCOL_LOWER_FIRST],
  [BYTES_UPPER, UCOL_UPPER_FIRST],
];

/** Deprecated codes with their replacements. Sorted. */
export const DEPRECATED_COUNTRIES: Bytes = ((): Bytes => {
  const all = "AN=CW BU=MM CS=RS DD=DE DY=BJ FX=FR HV=BF NH=VU RH=ZW SU=RU TP=TL UK=GB VD=VN YD=YE YU=RS ZR=CD ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(96 / 6);
  return units.subarray(0, count * 6);
})();

export const COLLATIONDATAREADER_REORDER_CODES: [usize, i32] = [5, 4];

export const MIRRORS_OFFSET: usize = ((): usize => {
  const x = UBIDI_IX_TOP * 4;
  const at = UBIDI_IX_TRIE_SIZE * 4;
  if (!(UBIDI.length - at >= 4)) unreachable();
  return x + load32(UBIDI, at);
})();

export const ENGINES: Lasting<(Gc<Ref<Engine>> | null)[]> = madeTimes<Gc<Ref<Engine>> | null>(6, (): Gc<Ref<Engine>> | null => null);

export const MIRRORS: Bytes = ((): Bytes => {
  const at = UBIDI_IX_MIRROR_LENGTH * 4;
  if (!(UBIDI.length - at >= 4)) unreachable();
  return bytesViewTryFromOffset_U324(UBIDI, MIRRORS_OFFSET, load32(UBIDI, at))!;
})();

export const REORDER_TABLE: [usize, i32] = [6, 0x100];

export const SUBTAG_EMPTY_11: Pinned<Subtag11> = pinned(new Subtag11(new Uint8Array(11), 0));

export const SUBTAG_EMPTY_15: Pinned<Subtag15> = pinned(new Subtag15(new Uint8Array(15), 0));

export const SUBTAG_EMPTY_156: Pinned<Subtag156> = pinned(new Subtag156(new Uint8Array(156), 0));

export const SUBTAG_EMPTY_24: Pinned<Subtag24> = pinned(new Subtag24(new Uint8Array(24), 0));

export const SUBTAG_EMPTY_3: Pinned<Subtag3> = pinned(new Subtag3(new Uint8Array(3), 0));

export const SUBTAG_EMPTY_4: Pinned<Subtag4> = pinned(new Subtag4(new Uint8Array(4), 0));

export const SUBTAG_EMPTY_8: Pinned<Subtag8> = pinned(new Subtag8(new Uint8Array(8), 0));

export const SUBTAG_EMPTY_96: Pinned<Subtag96> = pinned(new Subtag96(new Uint8Array(96), 0));

export const COLLATIONDATAREADER_TRIE: [usize, i32] = [7, 8];

export const CANONICALIZE_MAP: Lasting<[Bytes, Bytes][]> = [
  [BYTES_ART___LOJBAN, BYTES_JBO],
  [BYTES_HY___AREVELA, BYTES_HY],
  [BYTES_HY___AREVMDA, BYTES_HYW],
  [BYTES_ZH___GUOYU, BYTES_ZH],
  [BYTES_ZH___HAKKA, BYTES_HAK],
  [BYTES_ZH___XIANG, BYTES_HSN],
  [BYTES_ZH__GAN, BYTES_GAN],
  [BYTES_ZH__MIN__NAN, BYTES_NAN],
  [BYTES_ZH__WUU, BYTES_WUU],
  [BYTES_ZH__YUE, BYTES_YUE],
];

export const CES: [usize, i32] = [9, 8];

/** The letters of fields. `l` is ignored, and all others are errors. */
export const PATTERN_CHARS: Bytes = bytesOf("GyMdkHmsSEDFwWahKzYeugAZvcLQqVUOXxrbB");

export const BY_LOCALE: Gc<Ref<Gc<Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<HashMapU8sOptionDayPeriodRules | ThrownUErrorCode>
> | null>(null);

export const CE32S: [usize, i32] = [11, 4];

export const DEFAULT_PATTERN: Lasting<u16[]> = fromLatin1_13(BYTES_YMMDD_20_HH_3A_MM_20_A);

/** Two ranges, each with its first code point and the Joining_Group values from there on. */
export const JG_ARRAYS: [[u32, Bytes], [u32, Bytes]] = ((): [[u32, Bytes], [u32, Bytes]] => {
  const at = UBIDI_IX_JG_START * 4;
  if (!(UBIDI.length - at >= 4)) unreachable();
  const x = load32(UBIDI, at);
  const at6 = UBIDI_IX_JG_START2 * 4;
  if (!(UBIDI.length - at6 >= 4)) unreachable();
  const start2 = load32(UBIDI, at6);
  const at7 = MIRRORS_OFFSET + Math.trunc(MIRRORS.length / 4) * 4;
  const arrays: Bytes = cut(UBIDI, at7);
  const at8 = UBIDI_IX_JG_LIMIT * 4;
  if (!(UBIDI.length - at8 >= 4)) unreachable();
  const at9 = load32(UBIDI, at8) - x;
  const jgArray = cut(arrays, 0, at9);
  const rest = cut(arrays, at9);
  const jgArray2 = jgArray;
  const rest2 = rest;
  const at10 = UBIDI_IX_JG_LIMIT2 * 4;
  if (!(UBIDI.length - at10 >= 4)) unreachable();
  const at11 = load32(UBIDI, at10) - start2;
  const jgArray22: Bytes = cut(rest2, 0, at11);
  return [
    [x >>> 0, jgArray2],
    [start2 >>> 0, jgArray22],
  ];
})();

export const CONTEXTS: [usize, i32] = [13, 2];

export const JPANYEAR: Bytes = bytesOf("numbers=jpanyear");

export const LOAD_TAILORING_ROOT: Gc<Ref<Gc<Ref<Pinned<CollationTailoring> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<CollationTailoring> | ThrownUErrorCode>
> | null>(null);

export const UNSAFE_BWD: [usize, i32] = [14, 2];

export const DEFAULT_HOUR_FORMAT: Lasting<u16[]> = fromLatin1_11(BYTES_2B_H_3A_MM_3B_2D_H_3A_MM);

export const FAST_LATIN_TABLE: [usize, i32] = [15, 2];

export const DEFAULT_GMT_DIGITS: Lasting<u32[]> = [48, 49, 50, 51, 52, 53, 54, 55, 56, 57];

export const SCRIPTS: [usize, i32] = [16, 2];

export const THAI: WordScript = new WordScript(
  USCRIPT_THAI,
  (c: u32): boolean => {
    if ((c >= 3585 && c <= 3630) || (c >= 3648 && c <= 3652)) return true;
    return false;
  },
  (c: u32): boolean => {
    let x: boolean;
    switch (c) {
      case 3633:
      case 3648:
      case 3649:
      case 3650:
      case 3651:
      case 3652: {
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
  true,
  5,
);

export const GENDERS: Lasting<Bytes[]> = [
  BYTES_ANIMATE,
  BYTES_COMMON,
  BYTES_FEMININE,
  BYTES_INANIMATE,
  BYTES_MASCULINE,
  BYTES_NEUTER,
  BYTES_PERSONAL,
];

export const TEN: u32 = saturatingAddU32(1, 9);

export const SPANISH: Lasting<[string, string, (a: Lasting<u16[]>) => boolean][]> = [
  ["{0} y {1}", "{0} e {1}", shouldChangeToE],
  ["{0} o {1}", "{0} u {1}", shouldChangeToU],
];

/** 16 indexes (offsets in 32-bit units), the main trie, and the indexed sections. */
export const UPROPS: Bytes = bytesOf(afterHeader(FILE_ICU_DATA_UPROPS_ICU));
