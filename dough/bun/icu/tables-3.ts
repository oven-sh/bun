// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables-2.ts";
import { ch, floatOf, load32, u64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { afterHeader } from "../rust/icu.ts";
import { EPOCH_START_AS_JULIAN_DAY } from "./constants.ts";
import {
  NUMBER_PATTERNSTRING_MINUS,
  NUMBER_PATTERNSTRING_PLUS,
  TILDE,
  UCASE_IX_EXC_LENGTH,
  UCASE_IX_TOP,
  UCASE_IX_TRIE_SIZE,
  UCHAR_ALPHABETIC,
  UCHAR_ASCII_HEX_DIGIT,
  UCHAR_DASH,
  UCHAR_DEFAULT_IGNORABLE_CODE_POINT,
  UCHAR_DEPRECATED,
  UCHAR_DIACRITIC,
  UCHAR_EXTENDER,
  UCHAR_GRAPHEME_BASE,
  UCHAR_GRAPHEME_EXTEND,
  UCHAR_GRAPHEME_LINK,
  UCHAR_HEX_DIGIT,
  UCHAR_HYPHEN,
  UCHAR_IDEOGRAPHIC,
  UCHAR_IDS_BINARY_OPERATOR,
  UCHAR_IDS_TRINARY_OPERATOR,
  UCHAR_ID_CONTINUE,
  UCHAR_ID_START,
  UCHAR_LOGICAL_ORDER_EXCEPTION,
  UCHAR_MATH,
  UCHAR_NONCHARACTER_CODE_POINT,
  UCHAR_PATTERN_SYNTAX,
  UCHAR_PATTERN_WHITE_SPACE,
} from "./constants-2.ts";
import {
  UCHAR_PREPENDED_CONCATENATION_MARK,
  UCHAR_QUOTATION_MARK,
  UCHAR_RADICAL,
  UCHAR_S_TERM,
  UCHAR_TERMINAL_PUNCTUATION,
  UCHAR_UNIFIED_IDEOGRAPH,
  UCHAR_VARIATION_SELECTOR,
  UCHAR_WHITE_SPACE,
  UCHAR_XID_CONTINUE,
  UCHAR_XID_START,
  U_MILLIS_PER_DAY,
} from "./constants-3.ts";
import { ArrayVecU89 } from "./records.ts";
import { Cutover } from "./records-2.ts";
import { HashMapVecU8ResultArcNumberFormatUErrorCode, IntervalField } from "./records-4.ts";
import { ResourceTable } from "./records-8.ts";
import { UTrie2, UTrie2ValueBits } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import {
  BYTES_0123456789,
  BYTES_AMI,
  BYTES_ART_2D_LOJBAN,
  BYTES_ASE,
  BYTES_BFI,
  BYTES_BNN,
  BYTES_BZS,
  BYTES_CMN,
  BYTES_COPT,
  BYTES_CSN,
  BYTES_DSE,
  BYTES_DSL,
  BYTES_EN_2D_GB_2D_OED,
  BYTES_EN_2D_GB_2D_OXENDICT,
  BYTES_EN_2D_X_2D_I_2D_DEFAULT,
  BYTES_FSL,
  BYTES_GAN,
  BYTES_GSG,
  BYTES_GSS,
  BYTES_HAK,
  BYTES_HAN,
  BYTES_HANI,
  BYTES_HSN,
  BYTES_ISE,
  BYTES_ISG,
  BYTES_I_2D_AMI,
  BYTES_I_2D_BNN,
  BYTES_I_2D_DEFAULT,
  BYTES_I_2D_ENOCHIAN,
  BYTES_I_2D_HAK,
  BYTES_I_2D_KLINGON,
  BYTES_I_2D_LUX,
  BYTES_I_2D_MINGO,
  BYTES_I_2D_NAVAJO,
  BYTES_I_2D_PWN,
  BYTES_I_2D_TAO,
  BYTES_I_2D_TAY,
  BYTES_I_2D_TSU,
  BYTES_JA_2D_LATN_2D_ALALC97,
  BYTES_JA_2D_LATN_2D_HEPBURN_2D_HEPLOC,
  BYTES_JBO,
  BYTES_JSL,
} from "./literals.ts";
import {
  BYTES_LAO,
  BYTES_LAOO,
  BYTES_LATN_0_0_0_0_0,
  BYTES_LB,
  BYTES_MFS,
  BYTES_MIAO,
  BYTES_MRO,
  BYTES_MROO,
  BYTES_NAN,
  BYTES_NAN_2D_X_2D_ZH_2D_MIN,
  BYTES_NB,
  BYTES_NCS,
  BYTES_NKO,
  BYTES_NKOO,
  BYTES_NN,
  BYTES_NO_2D_BOK,
  BYTES_NO_2D_NYN,
  BYTES_NSL,
  BYTES_NV,
  BYTES_PLRD,
  BYTES_PSR,
  BYTES_PWN,
  BYTES_QAAC,
  BYTES_QAAI,
  BYTES_SEE_2D_X_2D_I_2D_MINGO,
  BYTES_SFB,
  BYTES_SFS,
  BYTES_SGG,
  BYTES_SGN_2D_BE_2D_FR,
  BYTES_SGN_2D_BE_2D_NL,
  BYTES_SGN_2D_BR,
  BYTES_SGN_2D_CH_2D_DE,
  BYTES_SGN_2D_CO,
  BYTES_SGN_2D_DE,
  BYTES_SGN_2D_DK,
  BYTES_SGN_2D_ES,
  BYTES_SGN_2D_FR,
  BYTES_SGN_2D_GB,
  BYTES_SGN_2D_GR,
  BYTES_SGN_2D_IE,
  BYTES_SGN_2D_IT,
  BYTES_SGN_2D_JP,
  BYTES_SGN_2D_MX,
  BYTES_SGN_2D_NI,
  BYTES_SGN_2D_NL,
  BYTES_SGN_2D_NO,
  BYTES_SGN_2D_PT,
  BYTES_SGN_2D_SE,
  BYTES_SGN_2D_US,
  BYTES_SGN_2D_ZA,
  BYTES_SSP,
  BYTES_SWL,
  BYTES_TAO,
  BYTES_TAY,
  BYTES_TLH,
  BYTES_TSU,
  BYTES_UND_2D_X_2D_I_2D_ENOCHIAN,
  BYTES_VAI,
  BYTES_VAII,
  BYTES_VGT,
  BYTES_WUU,
  BYTES_YI,
  BYTES_YIII,
  BYTES_YUE,
  BYTES_ZH_2D_CMN,
  BYTES_ZH_2D_GAN,
  BYTES_ZH_2D_GUOYU,
  BYTES_ZH_2D_HAKKA,
  BYTES_ZH_2D_MIN,
  BYTES_ZH_2D_MIN_2D_NAN,
  BYTES_ZH_2D_WUU,
  BYTES_ZH_2D_XIANG,
  BYTES_ZH_2D_YUE,
} from "./literals-2.ts";
import { BYTES_ZINH } from "./literals-3.ts";
import { EMPTY_TRIE_TABLE } from "./tables-2.ts";
import { filled1024U64 } from "./members.ts";
import { fromLatin1_10 } from "./icu-common-utf16.ts";
import { bytesViewTryFromOffset_U162 } from "./icu-common-bytes.ts";
import { uTrie2OpenFromSerialized } from "./icu-common-utrie2.ts";
import { hashMapDefault_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj } from "./model-hashbrown-map.ts";
import FILE_ICU_DATA_UCASE_ICU from "./text/icu/data/ucase.icu.txt" with { type: "text" };

/** The binary properties in vector word 1, by bit. ICU4C: uprops.h */
export const UPROPS_FLAGS: Lasting<i32[]> = [
  UCHAR_WHITE_SPACE,
  UCHAR_DASH,
  UCHAR_HYPHEN,
  UCHAR_QUOTATION_MARK,
  UCHAR_TERMINAL_PUNCTUATION,
  UCHAR_MATH,
  UCHAR_HEX_DIGIT,
  UCHAR_ASCII_HEX_DIGIT,
  UCHAR_ALPHABETIC,
  UCHAR_IDEOGRAPHIC,
  UCHAR_DIACRITIC,
  UCHAR_EXTENDER,
  UCHAR_NONCHARACTER_CODE_POINT,
  UCHAR_GRAPHEME_EXTEND,
  UCHAR_GRAPHEME_LINK,
  UCHAR_IDS_BINARY_OPERATOR,
  UCHAR_IDS_TRINARY_OPERATOR,
  UCHAR_RADICAL,
  UCHAR_UNIFIED_IDEOGRAPH,
  UCHAR_DEFAULT_IGNORABLE_CODE_POINT,
  UCHAR_DEPRECATED,
  UCHAR_LOGICAL_ORDER_EXCEPTION,
  UCHAR_XID_START,
  UCHAR_XID_CONTINUE,
  UCHAR_ID_START,
  UCHAR_ID_CONTINUE,
  UCHAR_GRAPHEME_BASE,
  UCHAR_S_TERM,
  UCHAR_VARIATION_SELECTOR,
  UCHAR_PATTERN_SYNTAX,
  UCHAR_PATTERN_WHITE_SPACE,
  UCHAR_PREPENDED_CONCATENATION_MARK,
];

export const UPROPS_FLAGS_AT_HAND: Inline<Lasting<i32[]>, 32> = UPROPS_FLAGS.slice();

/** A bit set of the valid two-letter regions, indexed by `first * 26 + second`. */
export const VALID_REGION_MAP: Lasting<u32[]> = [
  0xeedf597c, 0xdeddbdef, 0x15943f3f, 0xe00d580, 0xb0095c00, 0x15fb9f, 0x781c068d, 0x340400f, 0xf42b1d00, 0xfd4f8141, 0x25d7fffc, 0x100084b,
  0x538f3c40, 0x40000001, 0xfdf15100, 0x9fbb7ae7, 0x410419a, 0x408557, 0x4002, 0x100001, 0x400408, 1,
];

export const VALID_REGION_MAP_AT_HAND: Inline<Lasting<u32[]>, 22> = VALID_REGION_MAP.slice();

export const WRITE_AFFIX_TABLE: Lasting<u16[]> = [TILDE, NUMBER_PATTERNSTRING_PLUS];

export const WRITE_AFFIX_TABLE_2: Lasting<u16[]> = [TILDE, NUMBER_PATTERNSTRING_MINUS];

export const UNSAFE_SERIALIZED_DATA: Lasting<u16[]> = [
  34042, 450, 52, 53, 76, 77, 160, 161, 0x300, 847, 848, 880, 937, 938, 994, 995, 1071, 1072, 1155, 1160, 1329, 1330, 1425, 1470, 1471,
  1472, 1473, 1475, 1476, 1478, 1479, 1482, 1488, 1489, 1552, 1563, 1576, 1577, 1611, 1632, 1648, 1649, 1750, 1757, 1759, 1765, 1767, 1769,
  1770, 1774, 1808, 1810, 1840, 1867, 1932, 1933, 1994, 1995, 2027, 2036, 2045, 2046, 0x800, 0x801, 2070, 2074, 2075, 2084, 2085, 2088,
  2089, 2094, 0x840, 2113, 2137, 2140, 2199, 2208, 2250, 2274, 2275, 0x900, 2309, 2310, 2364, 2365, 2381, 2382, 2385, 2389, 2453, 2454,
  2492, 2493, 2494, 2495, 2509, 2510, 2519, 2520, 2558, 2559, 2581, 2582, 2620, 2621, 2637, 2638, 2709, 2710, 2748, 2749, 2765, 2766, 2837,
  2838, 2876, 2877, 2878, 2879, 2893, 2894, 2902, 2904, 2965, 2966, 3006, 3007, 3021, 3022, 3031, 3032, 3093, 3094, 3132, 3133, 3149, 3150,
  3157, 3159, 3221, 3222, 3260, 3261, 3266, 3267, 3277, 3278, 3285, 3287, 3349, 3350, 3387, 3389, 3390, 3391, 3405, 3406, 3415, 3416, 3461,
  3462, 3530, 3531, 3535, 3536, 3551, 3552, 3585, 3631, 3634, 3635, 3640, 3643, 3656, 3660, 3713, 3715, 3716, 3717, 3718, 3723, 3724, 3748,
  3749, 3750, 3751, 3759, 3762, 3763, 3768, 3771, 3784, 3788, 3804, 3808, 3864, 3866, 3893, 3894, 3895, 3896, 3897, 3898, 3904, 3905, 3953,
  3958, 3962, 3966, 3968, 3973, 3974, 3976, 4038, 4039, 0x1000, 0x1001, 4142, 4143, 4151, 4152, 4153, 4155, 4237, 4238, 4307, 4308, 4768,
  4769, 4957, 4960, 5060, 5061, 5312, 5313, 5775, 5776, 5792, 5793, 5891, 5892, 5908, 5910, 5923, 5924, 5940, 5941, 5955, 5956, 5987, 5988,
  6016, 6017, 6098, 6099, 6109, 6110, 6182, 6183, 6313, 6314, 6400, 6401, 6457, 6460, 6480, 6481, 6528, 6572, 6656, 6657, 6679, 6681, 6688,
  6689, 6752, 6753, 6773, 6781, 6783, 6784, 6832, 6846, 6847, 6897, 6917, 6918, 6964, 6966, 6980, 6981, 7019, 7028, 7043, 7044, 7082, 7084,
  7104, 7105, 7142, 7143, 7154, 7156, 7168, 7169, 7223, 7224, 7258, 7259, 7376, 7379, 7380, 7393, 7394, 7401, 7405, 7406, 7412, 7413, 7416,
  7418, 7616, 7680, 8220, 8221, 8364, 8365, 8400, 8413, 8417, 8418, 8421, 8433, 9786, 9787, 11264, 11265, 11503, 11506, 11568, 11569, 11647,
  11648, 11744, 11776, 12330, 12336, 12363, 12364, 12441, 12443, 12459, 12460, 12549, 12550, 23383, 23384, 41608, 41609, 42192, 42193,
  42313, 42314, 42607, 42608, 42612, 42622, 42654, 42657, 42736, 42738, 43008, 43009, 43014, 43015, 43052, 43053, 43072, 43073, 43138,
  43139, 43204, 43205, 43232, 43250, 43274, 43275, 43307, 43310, 43312, 43313, 43347, 43348, 43396, 43397, 43443, 43444, 43456, 43457,
  43520, 43521, 43648, 43697, 43698, 43701, 43703, 43705, 43710, 43712, 43713, 43714, 43766, 43767, 43968, 43969, 44013, 44014, 44032,
  44033, 55296, 55305, 55307, 55309, 55313, 55314, 55320, 55321, 55322, 55324, 55328, 55329, 55331, 55332, 55340, 55341, 55343, 55344,
  55348, 55349, 55352, 55355, 55482, 55483, 56320, 57344, 64286, 64287, 64976, 64977, 65056, 65072, 1, 0, 1, 1, 1, 509, 1, 510, 1, 0x280, 1,
  641, 1, 672, 1, 673, 1, 736, 1, 737, 1, 0x300, 1, 769, 1, 816, 1, 817, 1, 875, 1, 876, 1, 886, 1, 891, 1, 896, 1, 897, 1, 928, 1, 929, 1,
  1044, 1, 1045, 1, 1104, 1, 1105, 1, 0x480, 1, 1153, 1, 1205, 1, 1206, 1, 0x500, 1, 1281, 1, 1335, 1, 1336, 1, 1410, 1, 1411, 1, 1474, 1,
  1475, 1, 1607, 1, 1608, 1, 0x800, 1, 0x801, 1, 0x840, 1, 2113, 1, 2163, 1, 2164, 1, 2198, 1, 2199, 1, 2292, 1, 2293, 1, 0x900, 1, 2305, 1,
  2336, 1, 2337, 1, 2384, 1, 2385, 1, 2432, 1, 2433, 1, 2464, 1, 2465, 1, 0xa00, 1, 2561, 1, 2573, 1, 2574, 1, 2575, 1, 2576, 1, 2616, 1,
  2619, 1, 2623, 1, 2624, 1, 2656, 1, 2657, 1, 2709, 1, 2710, 1, 2776, 1, 2777, 1, 2789, 1, 2791, 1, 2816, 1, 2817, 1, 2880, 1, 2881, 1,
  2912, 1, 2913, 1, 2959, 1, 2960, 1, 0xc00, 1, 3073, 1, 3233, 1, 3234, 1, 3346, 1, 3347, 1, 3364, 1, 3368, 1, 3421, 1, 3422, 1, 3433, 1,
  3438, 1, 3720, 1, 3721, 1, 3755, 1, 3757, 1, 3787, 1, 3792, 1, 3824, 1, 3836, 1, 3837, 1, 3840, 1, 3865, 1, 3866, 1, 3906, 1, 3907, 1,
  3910, 1, 3921, 1, 3964, 1, 3965, 1, 3970, 1, 3974, 1, 4031, 1, 4032, 1, 4081, 1, 4082, 1, 4101, 1, 4102, 1, 4166, 1, 4167, 1, 4208, 1,
  4209, 1, 4223, 1, 0x1080, 1, 4227, 1, 4228, 1, 4281, 1, 4283, 1, 4304, 1, 4305, 1, 0x1100, 1, 4356, 1, 4391, 1, 4392, 1, 4403, 1, 4405, 1,
  4434, 1, 4435, 1, 4467, 1, 4468, 1, 4483, 1, 4484, 1, 4544, 1, 4545, 1, 4554, 1, 4555, 1, 4616, 1, 4617, 1, 4661, 1, 4663, 1, 4751, 1,
  4752, 1, 4798, 1, 4799, 1, 4841, 1, 4843, 1, 4885, 1, 4886, 1, 4923, 1, 4925, 1, 4926, 1, 4927, 1, 4941, 1, 4942, 1, 4951, 1, 4952, 1,
  4966, 1, 4973, 1, 4976, 1, 4981, 1, 5010, 1, 5011, 1, 5048, 1, 5049, 1, 5051, 1, 5052, 1, 5058, 1, 5059, 1, 5065, 1, 5066, 1, 5070, 1,
  5073, 1, 5138, 1, 5139, 1, 5186, 1, 5187, 1, 5190, 1, 5191, 1, 5214, 1, 5215, 1, 5252, 1, 5253, 1, 5296, 1, 5297, 1, 5306, 1, 5307, 1,
  5309, 1, 5310, 1, 5314, 1, 5316, 1, 5518, 1, 5519, 1, 5551, 1, 5552, 1, 5567, 1, 5569, 1, 5646, 1, 5647, 1, 5695, 1, 5696, 1, 5760, 1,
  5761, 1, 5814, 1, 5816, 1, 5911, 1, 5912, 1, 5931, 1, 5932, 1, 6155, 1, 6156, 1, 6201, 1, 6203, 1, 6324, 1, 6325, 1, 6412, 1, 6413, 1,
  6448, 1, 6449, 1, 6461, 1, 6463, 1, 6467, 1, 6468, 1, 6606, 1, 6607, 1, 6624, 1, 6625, 1, 6667, 1, 6668, 1, 6708, 1, 6709, 1, 6727, 1,
  6728, 1, 6748, 1, 6749, 1, 6809, 1, 6810, 1, 6848, 1, 6849, 1, 7108, 1, 7109, 1, 7182, 1, 7183, 1, 7231, 1, 7232, 1, 7282, 1, 7283, 1,
  7440, 1, 7441, 1, 7490, 1, 7491, 1, 7492, 1, 7494, 1, 7537, 1, 7538, 1, 7575, 1, 7576, 1, 7622, 1, 7623, 1, 7909, 1, 7910, 1, 7963, 1,
  7964, 1, 8001, 1, 8003, 1, 0x2000, 1, 0x2001, 1, 12261, 1, 12262, 1, 12627, 1, 12628, 1, 0x4400, 1, 17409, 1, 24860, 1, 24861, 1, 24862,
  1, 24865, 1, 24867, 1, 24870, 1, 24873, 1, 24874, 1, 24879, 1, 24880, 1, 27215, 1, 27216, 1, 27324, 1, 27325, 1, 27366, 1, 27367, 1,
  27376, 1, 27381, 1, 27420, 1, 27421, 1, 27440, 1, 27447, 1, 27973, 1, 27974, 1, 28007, 1, 28009, 1, 28051, 1, 28052, 1, 28061, 1, 28062,
  1, 28224, 1, 28225, 1, 28321, 1, 28322, 1, 28416, 1, 28417, 1, 28656, 1, 28658, 1, 33321, 1, 33322, 1, 35941, 1, 35942, 1, 36634, 1,
  36635, 1, 45508, 1, 45509, 1, 48160, 1, 48161, 1, 48286, 1, 48287, 1, 53543, 1, 53545, 1, 53605, 1, 53610, 1, 53613, 1, 53619, 1, 53627,
  1, 53635, 1, 53637, 1, 53644, 1, 53674, 1, 53678, 1, 53826, 1, 53829, 1, 53840, 1, 53843, 1, 53851, 1, 53853, 1, 53855, 1, 53856, 1,
  53888, 1, 53890, 1, 57344, 1, 57351, 1, 57352, 1, 57369, 1, 57371, 1, 57378, 1, 57379, 1, 57381, 1, 57382, 1, 57387, 1, 57487, 1, 57488,
  1, 57608, 1, 57609, 1, 57648, 1, 57655, 1, 58000, 1, 58001, 1, 58030, 1, 58031, 1, 58081, 1, 58082, 1, 58092, 1, 58096, 1, 58598, 1,
  58599, 1, 58604, 1, 58608, 1, 58832, 1, 58833, 1, 58862, 1, 58864, 1, 59093, 1, 59094, 1, 59107, 1, 59108, 1, 59110, 1, 59111, 1, 59118,
  1, 59120, 1, 59125, 1, 59126, 1, 59394, 1, 59395, 1, 59600, 1, 59607, 1, 59657, 1, 59658, 1, 59716, 1, 59723, 3, 59920, 3, 59921,
];

/** The ISO 4217 codes, current and deprecated. */
export const CURRENCY_LIST: Bytes = ((): Bytes => {
  const all =
    "ADP\u0000AED\u0000AFA\u0000AFN\u0000ALK\u0000ALL\u0000AMD\u0000ANG\u0000AOA\u0000AOK\u0000AON\u0000AOR\u0000ARA\u0000ARL\u0000ARM\u0000ARP\u0000ARS\u0000ATS\u0000AUD\u0000AWG\u0000AZM\u0000AZN\u0000BAD\u0000BAM\u0000BAN\u0000BBD\u0000BDT\u0000BEC\u0000BEF\u0000BEL\u0000BGL\u0000BGM\u0000BGN\u0000BGO\u0000BHD\u0000BIF\u0000BMD\u0000BND\u0000BOB\u0000BOL\u0000BOP\u0000BOV\u0000BRB\u0000BRC\u0000BRE\u0000BRL\u0000BRN\u0000BRR\u0000BRZ\u0000BSD\u0000BTN\u0000BUK\u0000BWP\u0000BYB\u0000BYN\u0000BYR\u0000BZD\u0000CAD\u0000CDF\u0000CHE\u0000CHF\u0000CHW\u0000CLE\u0000CLF\u0000CLP\u0000CNH\u0000CNX\u0000CNY\u0000COP\u0000COU\u0000CRC\u0000CSD\u0000CSK\u0000CUC\u0000CUP\u0000CVE\u0000CYP\u0000CZK\u0000DDM\u0000DEM\u0000DJF\u0000DKK\u0000DOP\u0000DZD\u0000ECS\u0000ECV\u0000EEK\u0000EGP\u0000ERN\u0000ESA\u0000ESB\u0000ESP\u0000ETB\u0000EUR\u0000FIM\u0000FJD\u0000FKP\u0000FRF\u0000GBP\u0000GEK\u0000GEL\u0000GHC\u0000GHS\u0000GIP\u0000GMD\u0000GNF\u0000GNS\u0000GQE\u0000GRD\u0000GTQ\u0000GWE\u0000GWP\u0000GYD\u0000HKD\u0000HNL\u0000HRD\u0000HRK\u0000HTG\u0000HUF\u0000IDR\u0000IEP\u0000ILP\u0000ILR\u0000ILS\u0000INR\u0000IQD\u0000IRR\u0000ISJ\u0000ISK\u0000ITL\u0000JMD\u0000JOD\u0000JPY\u0000KES\u0000KGS\u0000KHR\u0000KMF\u0000KPW\u0000KRH\u0000KRO\u0000KRW\u0000KWD\u0000KYD\u0000KZT\u0000LAK\u0000LBP\u0000LKR\u0000LRD\u0000LSL\u0000LSM\u0000LTL\u0000LTT\u0000LUC\u0000LUF\u0000LUL\u0000LVL\u0000LVR\u0000LYD\u0000MAD\u0000MAF\u0000MCF\u0000MDC\u0000MDL\u0000MGA\u0000MGF\u0000MKD\u0000MKN\u0000MLF\u0000MMK\u0000MNT\u0000MOP\u0000MRO\u0000MRU\u0000MTL\u0000MTP\u0000MUR\u0000MVP\u0000MVR\u0000MWK\u0000MXN\u0000MXP\u0000MXV\u0000MYR\u0000MZE\u0000MZM\u0000MZN\u0000NAD\u0000NGN\u0000NIC\u0000NIO\u0000NLG\u0000NOK\u0000NPR\u0000NZD\u0000OMR\u0000PAB\u0000PEI\u0000PEN\u0000PES\u0000PGK\u0000PHP\u0000PKR\u0000PLN\u0000PLZ\u0000PTE\u0000PYG\u0000QAR\u0000RHD\u0000ROL\u0000RON\u0000RSD\u0000RUB\u0000RUR\u0000RWF\u0000SAR\u0000SBD\u0000SCR\u0000SDD\u0000SDG\u0000SDP\u0000SEK\u0000SGD\u0000SHP\u0000SIT\u0000SKK\u0000SLE\u0000SLL\u0000SOS\u0000SRD\u0000SRG\u0000SSP\u0000STD\u0000STN\u0000SUR\u0000SVC\u0000SYP\u0000SZL\u0000THB\u0000TJR\u0000TJS\u0000TMM\u0000TMT\u0000TND\u0000TOP\u0000TPE\u0000TRL\u0000TRY\u0000TTD\u0000TWD\u0000TZS\u0000UAH\u0000UAK\u0000UGS\u0000UGX\u0000USD\u0000USN\u0000USS\u0000UYI\u0000UYP\u0000UYU\u0000UYW\u0000UZS\u0000VEB\u0000VED\u0000VEF\u0000VES\u0000VND\u0000VNN\u0000VUV\u0000WST\u0000XAF\u0000XAG\u0000XAU\u0000XBA\u0000XBB\u0000XBC\u0000XBD\u0000XCD\u0000XCG\u0000XDR\u0000XEU\u0000XFO\u0000XFU\u0000XOF\u0000XPD\u0000XPF\u0000XPT\u0000XRE\u0000XSU\u0000XTS\u0000XUA\u0000XXX\u0000YDD\u0000YER\u0000YUD\u0000YUM\u0000YUN\u0000YUR\u0000ZAL\u0000ZAR\u0000ZMK\u0000ZMW\u0000ZRN\u0000ZRZ\u0000ZWD\u0000ZWG\u0000ZWL\u0000ZWR\u0000";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(1232 / 4);
  return units.subarray(0, count * 4);
})();

/** The languages whose default script is not Latin. Sorted. */
export const DEFAULT_SCRIPTS: Bytes = ((): Bytes => {
  const all =
    "aaf=Mlym aao=Arab aat=Grek ab =Cyrl abh=Arab abl=Rjng abq=Cyrl abv=Arab acm=Arab acq=Arab acw=Arab acx=Arab adf=Arab adx=Tibt ady=Cyrl ae =Avst aeb=Arab aec=Arab aee=Arab aeq=Arab afb=Arab agi=Deva agj=Ethi agx=Cyrl ahg=Ethi aho=Ahom ahr=Deva aib=Arab aii=Syrc aij=Hebr ain=Kana aio=Mymr aiq=Arab akk=Xsux akv=Cyrl alk=Laoo all=Mlym alr=Cyrl alt=Cyrl alw=Ethi am =Ethi ams=Jpan amw=Syrc ani=Cyrl anp=Deva anq=Deva anr=Deva anu=Ethi aot=Beng apc=Arab apd=Arab aph=Deva aqc=Cyrl ar =Arab arc=Armi arq=Arab ars=Arab ary=Arab arz=Arab as =Beng ase=Sgnw ask=Arab asr=Deva atn=Arab atv=Cyrl auj=Arab auz=Arab av =Cyrl avd=Arab avl=Arab awa=Deva awn=Ethi axm=Armn ayh=Arab ayl=Arab ayn=Arab ayp=Arab azb=Arab ba =Cyrl bal=Arab bap=Deva bax=Bamu bbl=Geor bcq=Ethi bdv=Orya bdz=Arab be =Cyrl bee=Deva bej=Arab bfb=Deva bfq=Taml bft=Arab bfu=Tibt bfw=Orya bfy=Deva bfz=Deva bg =Cyrl bgc=Deva bgd=Deva bgn=Arab bgp=Arab bgq=Deva bgw=Deva bgx=Grek bha=Deva bhb=Deva bhd=Deva bhe=Arab bhh=Cyrl bhi=Deva bhj=Deva bhm=Arab bhn=Syrc bho=Deva bht=Deva bhu=Deva bix=Deva biy=Deva bjf=Syrc bjj=Deva bjm=Arab bkk=Tibt blk=Mymr blt=Tavt bmj=Deva bn =Beng bns=Deva bo =Tibt bph=Cyrl bpx=Deva bpy=Beng bqi=Arab bra=Deva brb=Khmr brd=Deva brh=Arab brk=Arab bro=Tibt brv=Laoo brw=Knda brx=Deva bsh=Arab bsk=Arab bst=Ethi btd=Batk btm=Batk btv=Deva bua=Cyrl bwe=Mymr bxm=Cyrl bxu=Mong byh=Deva byn=Ethi byw=Deva bzi=Thai cbn=Thai ccp=Cakm cde=Telu cdh=Deva cdi=Gujr cdj=Deva cdm=Deva cdn=Deva cdo=Hans cdz=Beng ce =Cyrl cgk=Tibt chg=Arab chm=Cyrl chr=Cher chx=Deva cih=Deva cja=Arab cji=Cyrl cjm=Cham cjy=Hans ckb=Arab ckt=Cyrl clh=Arab clw=Cyrl cmg=Soyo cna=Tibt cnp=Hans cnu=Tfng cog=Thai cop=Copt cpg=Grek cpx=Hans cr =Cans crh=Cyrl crj=Cans crk=Cans crl=Cans crm=Cans csh=Mymr csj=Mymr csp=Hans csw=Cans ctd=Pauc ctg=Beng ctn=Deva ctt=Taml cty=Taml cu =Cyrl cuu=Lana cv =Cyrl czh=Hans czk=Hebr daq=Deva dar=Cyrl dcc=Arab ddo=Cyrl def=Arab deh=Arab der=Beng dgl=Arab dhi=Deva dhn=Gujr dho=Gujr dhw=Deva dka=Tibt dlg=Cyrl dmf=Medf dmk=Arab dml=Arab dng=Cyrl dnu=Mymr dnv=Mymr doi=Deva dox=Ethi dre=Tibt drq=Deva drs=Ethi dry=Deva dso=Orya dty=Deva dub=Gujr duh=Deva dus=Deva dv =Thaa dwk=Orya dwz=Deva dz =Tibt dzl=Tibt ecr=Grek ecy=Cprt egy=Egyp eky=Kali el =Grek emg=Deva emu=Deva enf=Cyrl enh=Cyrl era=Taml esg=Gonm esh=Arab ett=Ital eve=Cyrl evn=Cyrl fa =Arab fay=Arab faz=Arab fia=Arab fmu=Deva fub=Arab gan=Hans gaq=Orya gas=Gujr gau=Telu gbj=Orya gbk=Deva gbl=Gujr gbm=Deva gbz=Arab gdb=Orya gdo=Cyrl gdx=Deva gez=Ethi ggg=Arab gha=Arab ghe=Deva gho=Tfng ghr=Arab ght=Tibt gig=Arab gin=Cyrl gjk=Arab gju=Arab gld=Cyrl glh=Arab glk=Arab gml=Latf gmv=Ethi gmy=Linb goe=Tibt gof=Ethi goj=Deva gok=Deva gon=Deva got=Goth gra=Deva grc=Grek grr=Arab grt=Beng gru=Ethi gu =Gujr gvr=Deva gwc=Arab gwf=Arab gwt=Arab gyo=Deva gzi=Arab hac=Arab hak=Hans har=Ethi haz=Arab hbo=Hebr hdy=Ethi he =Hebr hi =Deva hif=Deva hii=Takr hit=Xsux hkh=Arab hlb=Deva hlu=Hluw hmd=Plrd hmj=Bopo hmq=Bopo hnd=Arab hne=Deva hnj=Hmnp hnm=Hans hno=Arab hoc=Deva hoh=Arab hoj=Deva how=Hani hoy=Deva hpo=Mymr hrt=Syrc hrz=Arab hsn=Hans hss=Arab htx=Xsux hut=Deva huy=Hebr huz=Cyrl hy =Armn hyw=Armn ii =Yiii imy=Lyci inh=Cyrl int=Mymr ior=Ethi iru=Taml isk=Arab itk=Hebr itl=Cyrl iu =Cans iw =Hebr ja =Jpan jad=Arab jat=Arab jbe=Hebr jbn=Arab jct=Cyrl jda=Tibt jdg=Arab jdt=Cyrl jee=Deva jge=Geor ji =Hebr jje=Hang jkp=Mymr jml=Deva jna=Takr jnd=Arab jnl=Deva jns=Deva jog=Arab jpa=Hebr jpr=Hebr jrb=Hebr juc=Jurc jul=Deva jun=Orya juy=Orya jya=Tibt jye=Hebr ka =Geor kaa=Cyrl kap=Cyrl kaw=Bali kbd=Cyrl kbg=Tibt kbu=Arab kby=Arab kca=Cyrl kcy=Arab kdq=Beng kdt=Thai ket=Cyrl kev=Mlym kex=Deva key=Telu kfa=Knda kfb=Deva kfc=Telu kfd=Knda kfe=Taml kfg=Knda kfh=Mlym kfi=Taml kfk=Deva kfm=Arab kfp=Deva kfq=Deva kfr=Deva kfs=Deva kfu=Deva kfx=Deva kfy=Deva kgj=Deva kgy=Tibt khb=Talu khf=Thai khg=Tibt khn=Deva kho=Brah kht=Mymr khv=Cyrl khw=Arab kif=Deva kim=Cyrl kip=Deva kjg=Laoo kjh=Cyrl kjl=Deva kjo=Deva kjp=Mymr kjt=Thai kjz=Tibt kk =Cyrl kkf=Tibt kkh=Lana kkt=Deva kle=Deva klj=Arab klr=Deva km =Khmr kmj=Deva kmz=Arab kn =Knda knn=Deva ko =Kore koi=Cyrl kok=Deva kpt=Cyrl kpy=Cyrl kqd=Syrc kqy=Ethi kra=Deva krc=Cyrl krk=Cyrl krr=Khmr kru=Deva krv=Khmr ks =Arab ksu=Mymr ksw=Mymr ksz=Deva ktb=Ethi kte=Deva ktl=Arab ktp=Plrd kuf=Laoo kum=Cyrl kv =Cyrl kva=Cyrl kvq=Mymr kvt=Mymr kvx=Arab kvy=Kali kwx=Deva kxf=Mymr kxk=Mymr kxm=Thai kxp=Arab ky =Cyrl kyu=Kali kyv=Deva kyw=Deva kzq=Deva lab=Lina lad=Hebr lae=Deva lah=Arab lbe=Cyrl lbf=Deva lbj=Tibt lbm=Deva lbo=Laoo lbr=Deva lcp=Thai lep=Lepc lez=Cyrl lhm=Deva lhs=Syrc lif=Deva lis=Lisu lkh=Tibt lki=Arab lmh=Deva lmn=Telu lo =Laoo loy=Deva lpo=Plrd lrc=Arab lrk=Arab lrl=Arab lsa=Arab lsd=Hebr lss=Arab ltc=Hant luh=Hans luk=Tibt luu=Deva luv=Arab luz=Arab lwl=Thai lwm=Thai lya=Tibt lzh=Hant mag=Deva mai=Deva mby=Arab mde=Arab mdf=Cyrl mdx=Ethi mdy=Ethi mey=Arab mfa=Arab mfi=Arab mga=Latg mgp=Deva mhj=Arab mid=Mand mjl=Deva mjq=Mlym mjr=Mlym mjt=Deva mju=Telu mjv=Mlym mjz=Deva mk =Cyrl mkb=Deva mke=Deva mki=Arab mkm=Thai ml =Mlym mlf=Thai mn =Cyrl mnc=Mong mni=Beng mnj=Arab mnp=Hans mns=Cyrl mnw=Mymr mpz=Thai mr =Deva mra=Thai mrj=Cyrl mro=Mroo mrr=Deva mtm=Cyrl mtr=Deva mud=Cyrl muk=Tibt mut=Deva muv=Taml muz=Ethi mve=Arab mvf=Mong mvy=Arab mvz=Ethi mwr=Deva mwt=Mymr mww=Hmnp my =Mymr mym=Ethi myv=Cyrl myz=Mand mzb=Arab mzn=Arab nan=Hans nao=Deva ncd=Deva ncq=Laoo ndf=Cyrl ne =Deva neg=Cyrl neh=Tibt nei=Xsux nev=Laoo new=Deva ngt=Laoo nio=Cyrl nit=Telu niv=Cyrl nli=Arab nll=Deva nlm=Arab nlx=Deva nmm=Deva nnp=Wcho nod=Lana noe=Deva nog=Cyrl noi=Deva non=Runr nos=Yiii npb=Tibt nqo=Nkoo nrn=Runr nsd=Yiii nsf=Yiii nsk=Cans nst=Tnsa nsv=Yiii nty=Yiii ntz=Arab nwc=Newa nwx=Deva nyl=Thai nyq=Arab nyw=Thai oaa=Cyrl oac=Cyrl oak=Beng oar=Syrc oav=Geor obm=Phnx obr=Mymr och=Seal odk=Arab oht=Xsux oj =Cans ojs=Cans okm=Hang oko=Hani okz=Khmr ola=Deva ole=Tibt omk=Cyrl omp=Mtei omr=Modi omx=Mymr omy=Arab oon=Deva or =Orya ort=Telu oru=Arab orv=Cyrl os =Cyrl osa=Osge osc=Ital osd=Cyrl osi=Java ota=Arab otb=Tibt otk=Orkh oty=Gran oui=Ougr oyb=Laoo pa =Guru pal=Phli paq=Cyrl pbt=Arab pcb=Khmr pce=Mymr pcf=Mlym pcg=Mlym pch=Deva pci=Deva pcj=Telu peg=Orya peo=Xpeo pgd=Khar pgg=Deva pgl=Ogam pgn=Ital phd=Deva phk=Mymr phl=Arab phn=Phnx pho=Laoo phr=Arab pht=Thai phu=Thai phv=Arab phw=Deva pka=Brah pkr=Mlym plk=Arab pll=Mymr pmh=Brah pnt=Grek pnx=Laoo prc=Arab prd=Arab prt=Thai prx=Arab ps =Arab psh=Arab psi=Arab pst=Arab psu=Brah pum=Deva pwo=Mymr pwr=Deva pww=Thai pyx=Mymr qxq=Arab raa=Deva rab=Deva raf=Deva rah=Beng raj=Deva rav=Deva rbb=Mymr rdb=Arab rei=Orya rhg=Rohg rji=Deva rjs=Deva rka=Khmr rki=Mymr rkt=Beng rmi=Armn rmt=Arab rmz=Mymr rsk=Cyrl rtw=Deva ru =Cyrl rue=Cyrl rut=Cyrl rwr=Deva ryu=Kana sa =Deva sah=Cyrl sam=Samr sat=Olck saz=Saur sbn=Arab sbu=Tibt sck=Deva scl=Arab scp=Deva sct=Laoo scu=Takr scx=Grek sd =Arab sdb=Arab sdf=Arab sdg=Arab sdh=Arab sdr=Beng sds=Arab sel=Cyrl sfm=Plrd sgh=Cyrl sgj=Deva sgr=Arab sgt=Tibt sgw=Ethi sgy=Arab shd=Arab shi=Tfng shm=Arab shn=Mymr shu=Arab shv=Arab si =Sinh sia=Cyrl sip=Tibt siy=Arab siz=Arab sjc=Hans sjd=Cyrl sjp=Deva sjt=Cyrl skb=Thai skj=Deva skr=Arab sle=Knda smh=Yiii smp=Samr smu=Khmr smy=Arab soa=Tavt sog=Sogd soi=Deva sou=Thai spt=Tibt spv=Orya sqo=Arab sqq=Laoo sqt=Arab sr =Cyrl srb=Sora srh=Arab srx=Deva srz=Arab ssh=Arab sss=Laoo sts=Arab stu=Lana stv=Ethi sty=Cyrl suz=Deva sva=Geor swb=Arab swi=Hani swv=Deva sxu=Runr syc=Syrc syl=Beng syn=Syrc syr=Syrc syw=Deva ta =Taml tab=Cyrl taj=Deva tbk=Tagb tcn=Deva tco=Mymr tcx=Taml tcy=Knda tda=Tfng tdb=Deva tdd=Tale tdg=Deva tdh=Deva te =Telu tes=Java tg =Cyrl tge=Deva tgf=Tibt th =Thai the=Deva thf=Deva thi=Tale thl=Deva thm=Thai thq=Deva thr=Deva ths=Deva ti =Ethi tig=Ethi tij=Deva tin=Cyrl tjl=Mymr tjo=Arab tkb=Deva tks=Arab tkt=Deva tmr=Syrc tnv=Cakm tov=Arab tpu=Khmr tra=Arab trg=Hebr trm=Arab trw=Arab tsd=Grek tsj=Tibt tt =Cyrl tth=Laoo tto=Laoo tts=Thai ttz=Deva tvn=Mymr twm=Tibt txg=Tang txo=Toto tyr=Tavt tyv=Cyrl ude=Cyrl udg=Mlym udi=Cyrl udm=Cyrl ug =Arab uga=Ugar ugh=Cyrl ugo=Thai uk =Cyrl uki=Orya ulc=Cyrl unr=Beng unx=Beng ur =Arab urk=Thai ush=Arab uum=Grek uzs=Arab vaa=Taml vaf=Arab vah=Deva vai=Vaii vas=Deva vav=Deva vay=Deva vgr=Arab vjk=Deva vmd=Knda vmh=Arab wal=Ethi wbk=Arab wbq=Telu wbr=Deva wle=Ethi wly=Deva wme=Deva wne=Arab wni=Arab wsg=Telu wsv=Arab wtm=Deva wuu=Hans xag=Aghb xal=Cyrl xan=Ethi xas=Cyrl xco=Chrs xcr=Cari xdq=Cyrl xhe=Arab xhm=Khmr xis=Orya xka=Arab xkc=Arab xkf=Tibt xkj=Arab xkk=Khmr xkp=Arab xlc=Lyci xld=Lydi xly=Elym xmf=Geor xmn=Mani xmr=Merc xna=Narb xnr=Deva xpg=Grek xpi=Ogam xpm=Cyrl xpr=Prti xrm=Cyrl xrn=Cyrl xsa=Sarb xsd=Sidt xsr=Deva xtq=Brah xua=Taml xub=Taml xuj=Taml xve=Ital xvi=Arab xwo=Cyrl xzh=Marc yai=Cyrl ybh=Deva ybi=Deva ydg=Arab yea=Mlym yej=Grek yeu=Telu ygp=Plrd yhd=Hebr yi =Hebr yig=Yiii yih=Hebr yin=Mymr yiv=Yiii ykg=Cyrl ykh=Cyrl yna=Plrd ynk=Cyrl yoi=Jpan yoy=Thai yrk=Cyrl ysd=Yiii ysn=Yiii ysp=Yiii ysr=Cyrl ysy=Plrd yud=Hebr yue=Hant yug=Cyrl yux=Cyrl ywq=Plrd ywu=Plrd zau=Tibt zba=Arab zch=Hani zdj=Arab zeh=Hani zen=Tfng zgb=Hani zgh=Tfng zgm=Hani zgn=Hani zh =Hans zhd=Hani zkn=Mymr zko=Cyrl zkt=Kits zkz=Cyrl zlj=Hani zln=Hani zlq=Hani zqe=Hani zrg=Orya zrp=Hebr zum=Arab zwa=Ethi zyg=Hani zyn=Hani zzj=Hani ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(9270 / 9);
  return units.subarray(0, count * 9);
})();

/** The three-letter ISO 639 codes that have a two-letter code. Sorted. */
export const LANGUAGES: Bytes = ((): Bytes => {
  const all =
    "aar=aa abk=ab afr=af aka=ak amh=am ara=ar arg=an asm=as ava=av ave=ae aym=ay aze=az bak=ba bam=bm bel=be ben=bn bis=bi bod=bo bos=bs bre=br bul=bg cat=ca ces=cs cha=ch che=ce chu=cu chv=cv cor=kw cos=co cre=cr cym=cy dan=da deu=de div=dv dzo=dz ell=el eng=en epo=eo est=et eus=eu ewe=ee fao=fo fas=fa fij=fj fin=fi fra=fr fry=fy ful=ff gla=gd gle=ga glg=gl glv=gv grn=gn guj=gu hat=ht hau=ha heb=he her=hz hin=hi hmo=ho hrv=hr hun=hu hye=hy ibo=ig ido=io iii=ii iku=iu ile=ie ina=ia ind=id ipk=ik isl=is ita=it jav=jv jaw=jw jpn=ja kal=kl kan=kn kas=ks kat=ka kau=kr kaz=kk khm=km kik=ki kin=rw kir=ky kom=kv kon=kg kor=ko kua=kj kur=ku lao=lo lat=la lav=lv lim=li lin=ln lit=lt ltz=lb lub=lu lug=lg mah=mh mal=ml mar=mr mkd=mk mlg=mg mlt=mt mol=mo mon=mn mri=mi msa=ms mya=my nau=na nav=nv nbl=nr nde=nd ndo=ng nep=ne nld=nl nno=nn nob=nb nor=no nya=ny oci=oc oji=oj ori=or orm=om oss=os pan=pa pli=pi pol=pl por=pt pus=ps que=qu roh=rm ron=ro run=rn rus=ru sag=sg san=sa sin=si slk=sk slv=sl sme=se smo=sm sna=sn snd=sd som=so sot=st spa=es sqi=sq srd=sc srp=sr ssw=ss sun=su swa=sw swe=sv tah=ty tam=ta tat=tt tel=te tgk=tg tgl=tl tha=th tir=ti ton=to tsn=tn tso=ts tuk=tk tur=tr twi=tw uig=ug ukr=uk urd=ur uzb=uz ven=ve vie=vi vol=vo wln=wa wol=wo xho=xh yid=yi yor=yo zha=za zho=zh zul=zu ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(1295 / 7);
  return units.subarray(0, count * 7);
})();

/** Seconds west of UTC, daylight time (0: never, 1: in June, 2: in December), the two abbreviations, and the ID. */
export const OFFSET_ZONE_MAPPINGS: Lasting<[i32, i32, string, string, string][]> = [
  [-45900, 2, "CHAST", "CHADT", "Pacific/Chatham"],
  [-43200, 1, "PETT", "PETST", "Asia/Kamchatka"],
  [-43200, 2, "NZST", "NZDT", "Pacific/Auckland"],
  [-43200, 1, "ANAT", "ANAST", "Asia/Anadyr"],
  [-39600, 1, "MAGT", "MAGST", "Asia/Magadan"],
  [-37800, 2, "LHST", "LHST", "Australia/Lord_Howe"],
  [-36000, 2, "EST", "EST", "Australia/Sydney"],
  [-36000, 1, "SAKT", "SAKST", "Asia/Sakhalin"],
  [-36000, 1, "VLAT", "VLAST", "Asia/Vladivostok"],
  [-34200, 2, "CST", "CST", "Australia/South"],
  [-32400, 1, "YAKT", "YAKST", "Asia/Yakutsk"],
  [-32400, 1, "CHOT", "CHOST", "Asia/Choibalsan"],
  [-31500, 2, "CWST", "CWST", "Australia/Eucla"],
  [-28800, 1, "IRKT", "IRKST", "Asia/Irkutsk"],
  [-28800, 1, "ULAT", "ULAST", "Asia/Ulaanbaatar"],
  [-28800, 2, "WST", "WST", "Australia/West"],
  [-25200, 1, "HOVT", "HOVST", "Asia/Hovd"],
  [-25200, 1, "KRAT", "KRAST", "Asia/Krasnoyarsk"],
  [-21600, 1, "NOVT", "NOVST", "Asia/Novosibirsk"],
  [-21600, 1, "OMST", "OMSST", "Asia/Omsk"],
  [-18000, 1, "YEKT", "YEKST", "Asia/Yekaterinburg"],
  [-14400, 1, "SAMT", "SAMST", "Europe/Samara"],
  [-14400, 1, "AMT", "AMST", "Asia/Yerevan"],
  [-14400, 1, "AZT", "AZST", "Asia/Baku"],
  [-10800, 1, "AST", "ADT", "Asia/Baghdad"],
  [-10800, 1, "MSK", "MSD", "Europe/Moscow"],
  [-10800, 1, "VOLT", "VOLST", "Europe/Volgograd"],
  [-7200, 0, "EET", "CEST", "Africa/Tripoli"],
  [-7200, 1, "EET", "EEST", "Europe/Athens"],
  [-7200, 1, "IST", "IDT", "Asia/Jerusalem"],
  [-3600, 0, "CET", "WEST", "Africa/Algiers"],
  [-3600, 2, "WAT", "WAST", "Africa/Windhoek"],
  [0, 1, "GMT", "IST", "Europe/Dublin"],
  [0, 1, "GMT", "BST", "Europe/London"],
  [0, 0, "WET", "WEST", "Africa/Casablanca"],
  [0, 0, "WET", "WET", "Africa/El_Aaiun"],
  [3600, 1, "AZOT", "AZOST", "Atlantic/Azores"],
  [3600, 1, "EGT", "EGST", "America/Scoresbysund"],
  [10800, 1, "PMST", "PMDT", "America/Miquelon"],
  [10800, 2, "UYT", "UYST", "America/Montevideo"],
  [10800, 1, "WGT", "WGST", "America/Godthab"],
  [10800, 2, "BRT", "BRST", "Brazil/East"],
  [12600, 1, "NST", "NDT", "America/St_Johns"],
  [14400, 1, "AST", "ADT", "Canada/Atlantic"],
  [14400, 2, "AMT", "AMST", "America/Cuiaba"],
  [14400, 2, "CLT", "CLST", "Chile/Continental"],
  [14400, 2, "FKT", "FKST", "Atlantic/Stanley"],
  [14400, 2, "PYT", "PYST", "America/Asuncion"],
  [18000, 1, "CST", "CDT", "America/Havana"],
  [18000, 1, "EST", "EDT", "US/Eastern"],
  [21600, 2, "EAST", "EASST", "Chile/EasterIsland"],
  [21600, 0, "CST", "MDT", "Canada/Saskatchewan"],
  [21600, 0, "CST", "CDT", "America/Guatemala"],
  [21600, 1, "CST", "CDT", "US/Central"],
  [25200, 1, "MST", "MDT", "US/Mountain"],
  [28800, 0, "PST", "PST", "Pacific/Pitcairn"],
  [28800, 1, "PST", "PDT", "US/Pacific"],
  [32400, 1, "AKST", "AKDT", "US/Alaska"],
  [36000, 1, "HAST", "HADT", "US/Aleutian"],
];

/** Legacy and redundant tags with their preferred values. Sorted by length. */
export const PREFERRED: Lasting<[Bytes, Bytes][]> = [
  [BYTES_I_2D_AMI, BYTES_AMI],
  [BYTES_I_2D_BNN, BYTES_BNN],
  [BYTES_I_2D_HAK, BYTES_HAK],
  [BYTES_I_2D_LUX, BYTES_LB],
  [BYTES_I_2D_PWN, BYTES_PWN],
  [BYTES_I_2D_TAO, BYTES_TAO],
  [BYTES_I_2D_TAY, BYTES_TAY],
  [BYTES_I_2D_TSU, BYTES_TSU],
  [BYTES_NO_2D_BOK, BYTES_NB],
  [BYTES_NO_2D_NYN, BYTES_NN],
  [BYTES_SGN_2D_BR, BYTES_BZS],
  [BYTES_SGN_2D_CO, BYTES_CSN],
  [BYTES_SGN_2D_DE, BYTES_GSG],
  [BYTES_SGN_2D_DK, BYTES_DSL],
  [BYTES_SGN_2D_ES, BYTES_SSP],
  [BYTES_SGN_2D_FR, BYTES_FSL],
  [BYTES_SGN_2D_GB, BYTES_BFI],
  [BYTES_SGN_2D_GR, BYTES_GSS],
  [BYTES_SGN_2D_IE, BYTES_ISG],
  [BYTES_SGN_2D_IT, BYTES_ISE],
  [BYTES_SGN_2D_JP, BYTES_JSL],
  [BYTES_SGN_2D_MX, BYTES_MFS],
  [BYTES_SGN_2D_NI, BYTES_NCS],
  [BYTES_SGN_2D_NL, BYTES_DSE],
  [BYTES_SGN_2D_NO, BYTES_NSL],
  [BYTES_SGN_2D_PT, BYTES_PSR],
  [BYTES_SGN_2D_SE, BYTES_SWL],
  [BYTES_SGN_2D_US, BYTES_ASE],
  [BYTES_SGN_2D_ZA, BYTES_SFS],
  [BYTES_ZH_2D_CMN, BYTES_CMN],
  [BYTES_ZH_2D_GAN, BYTES_GAN],
  [BYTES_ZH_2D_MIN, BYTES_NAN_2D_X_2D_ZH_2D_MIN],
  [BYTES_ZH_2D_WUU, BYTES_WUU],
  [BYTES_ZH_2D_YUE, BYTES_YUE],
  [BYTES_I_2D_MINGO, BYTES_SEE_2D_X_2D_I_2D_MINGO],
  [BYTES_I_2D_NAVAJO, BYTES_NV],
  [BYTES_ZH_2D_GUOYU, BYTES_CMN],
  [BYTES_ZH_2D_HAKKA, BYTES_HAK],
  [BYTES_ZH_2D_XIANG, BYTES_HSN],
  [BYTES_EN_2D_GB_2D_OED, BYTES_EN_2D_GB_2D_OXENDICT],
  [BYTES_I_2D_DEFAULT, BYTES_EN_2D_X_2D_I_2D_DEFAULT],
  [BYTES_I_2D_KLINGON, BYTES_TLH],
  [BYTES_SGN_2D_BE_2D_FR, BYTES_SFB],
  [BYTES_SGN_2D_BE_2D_NL, BYTES_VGT],
  [BYTES_SGN_2D_CH_2D_DE, BYTES_SGG],
  [BYTES_ART_2D_LOJBAN, BYTES_JBO],
  [BYTES_I_2D_ENOCHIAN, BYTES_UND_2D_X_2D_I_2D_ENOCHIAN],
  [BYTES_ZH_2D_MIN_2D_NAN, BYTES_NAN],
  [BYTES_JA_2D_LATN_2D_HEPBURN_2D_HEPLOC, BYTES_JA_2D_LATN_2D_ALALC97],
];

export const UHASH_PRIMES: Lasting<usize[]> = [
  7, 13, 31, 61, 127, 251, 509, 1021, 2039, 4093, 0x1fff, 16381, 32749, 65521, 0x1ffff, 0x3fffb, 0x7ffff, 0xffffd, 0x1ffff7, 0x3ffffd,
  0x7ffff1, 0xfffffd, 0x1ffffd9, 0x3fffffb, 0x7ffffd9, 0xfffffc7, 0x1ffffffd, 0x3fffffdd, 0x7fffffff,
];

/** Leap years by the 33-year rule for which the astronomical leap year is the following year. */
export const NON_LEAP_YEARS: Lasting<i16[]> = [
  1502, 1601, 1634, 1667, 1700, 1733, 1766, 1799, 1832, 1865, 1898, 1931, 1964, 1997, 2030, 2059, 2063, 2096, 2129, 2158, 2162, 2191, 2195,
  2224, 2228, 2257, 2261, 2290, 2294, 2323, 2327, 2356, 2360, 2389, 2393, 2422, 2426, 2455, 2459, 2488, 2492, 2521, 2525, 2554, 2558, 2587,
  2591, 2620, 2624, 2653, 2657, 2686, 2690, 2719, 2723, 2748, 2752, 2756, 2781, 2785, 2789, 2818, 2822, 2847, 2851, 2855, 2880, 2884, 2888,
  2913, 2917, 2921, 2946, 2950, 2954, 2979, 2983, 2987,
];

export const PI2: number = floatOf(0x400921fb54442d18n) * 2;

export const HIJRA_MILLIS: number = -42521587200000;

export const SYNODIC_MONTH: number = 29.530588853;

export const MONTH_CACHE: Lasting<u64[]> = filled1024U64(0n);

export const TROPICAL_YEAR: number = 365.242191;

/** Compared with lead bytes that are shifted right by 1. */
export const VALUE_LEADS: [i32, i32, i32, i32] = [16, 81, 108, 126];

export const DELTA_LEADS: [i32, i32, i32, i32] = [0, 192, 240, 254];

export const ONE_DAY: number = U_MILLIS_PER_DAY as number;

/** The short name of each script, in the order of `UScriptCode`. */
export const SCRIPT_NAMES: Bytes = ((): Bytes => {
  const all =
    "ZyyyZinhArabArmnBengBopoCherCoptCyrlDsrtDevaEthiGeorGothGrekGujrGuruHaniHangHebrHiraKndaKanaKhmrLaooLatnMlymMongMymrOgamItalOryaRunrSinhSyrcTamlTeluThaaThaiTibtCansYiiiTglgHanoBuhdTagbBraiCprtLimbLinbOsmaShawTaleUgarHrktBugiGlagKharSyloTaluTfngXpeoBaliBatkBlisBrahChamCirtCyrsEgydEgyhEgypGeokHansHantHmngHungIndsJavaKaliLatfLatgLepcLinaMandMayaMeroNkooOrkhPermPhagPhnxPlrdRoroSaraSyreSyrjSyrnTengVaiiVispXsuxZxxxZzzzCariJpanLanaLyciLydiOlckRjngSaurSgnwSundMoonMteiArmiAvstCakmKoreKthiManiPhliPhlpPhlvPrtiSamrTavtZmthZsymBamuLisuNkgbSarbBassDuplElbaGranKpelLomaMendMercNarbNbatPalmSindWaraAfakJurcMrooNshuShrdSoraTakrTangWoleHluwKhojTirhAghbMahjAhomHatrModiMultPaucSiddAdlmBhksMarcNewaOsgeHanbJamoZsyeGonmSoyoZanbDogrGongMakaMedfRohgSogdSogoElymHmnpNandWchoChrsDiakKitsYeziCpmnOugrTnsaTotoVithKawiNagmAranGaraGukhKraiOnaoSunuTodrTutgBerfSidtTayoTolsHntlPcunSeal";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(860 / 4);
  return units.subarray(0, count * 4);
})();

export const JULIAN_EPOCH_MS: number = -210866760000000;

/** The length up to which a text needs no allocation. */
export const US_STACKBUF_SIZE: usize = 27;

export const U_ICUDATA_LANG: Bytes = bytesOf("icudt79l-lang");

export const JD_EPOCH: number = 2447891.5;

export const U_ICUDATA_REGION: Bytes = bytesOf("icudt79l-region");

export const UCASE: Bytes = bytesOf(afterHeader(FILE_ICU_DATA_UCASE_ICU));

export const U_ICUDATA_CURR: Bytes = bytesOf("icudt79l-curr");

export const EXCEPTIONS_OFFSET: usize = ((): usize => {
  const x = UCASE_IX_TOP * 4;
  const at = UCASE_IX_TRIE_SIZE * 4;
  if (!(UCASE.length - at >= 4)) unreachable();
  return x + load32(UCASE, at);
})();

export const SUN_ETA_G: number = (279.403303 * floatOf(0x400921fb54442d18n)) / 180;

export const U_ICUDATA_ZONE: Bytes = bytesOf("icudt79l-zone");

export const SUN_OMEGA_G: number = (282.768422 * floatOf(0x400921fb54442d18n)) / 180;

export const U_ICUDATA_UNIT: Bytes = bytesOf("icudt79l-unit");

export const SUN_E: number = 0.016713;

export const UCASE_TRIE: UTrie2 = ((): UTrie2 => {
  const at = UCASE_IX_TOP * 4;
  return uTrie2OpenFromSerialized(UTrie2ValueBits.Bits16, cut(UCASE, at))!;
})();

export const U_ICUDATA_BRKITR: Bytes = bytesOf("icudt79l-brkitr");

export const MIN_MILLIS: number = ((-0x7f000000 - EPOCH_START_AS_JULIAN_DAY) as number) * ONE_DAY;

export const NUMBERING_SYSTEMS: Bytes = bytesOf("numberingSystems");

export const U_ICUDATA_COLL: Bytes = bytesOf("icudt79l-coll");

export const EXCEPTIONS: Bytes = ((): Bytes => {
  const at = UCASE_IX_EXC_LENGTH * 4;
  if (!(UCASE.length - at >= 4)) unreachable();
  return bytesViewTryFromOffset_U162(UCASE, EXCEPTIONS_OFFSET, load32(UCASE, at))!;
})();

export const LATIN_DIGITS: Lasting<u16[]> = fromLatin1_10(BYTES_0123456789);

export const MAX_MILLIS: number = ((0x7f000000 - EPOCH_START_AS_JULIAN_DAY) as number) * ONE_DAY;

export const MOON_L0: number = (318.351648 * floatOf(0x400921fb54442d18n)) / 180;

export const U_ICUDATA_RBNF: Bytes = bytesOf("icudt79l-rbnf");

/** The resource key of the table of collation types. */
export const COLLATIONS: Bytes = bytesOf("collations");

/** The three-letter ISO 3166 codes with their two-letter codes. Sorted. */
export const COUNTRIES: Bytes = ((): Bytes => {
  const all =
    "ABW=AW AFG=AF AGO=AO AIA=AI ALA=AX ALB=AL AND=AD ANT=AN ARE=AE ARG=AR ARM=AM ASM=AS ATA=AQ ATF=TF ATG=AG AUS=AU AUT=AT AZE=AZ BDI=BI BEL=BE BEN=BJ BES=BQ BFA=BF BGD=BD BGR=BG BHR=BH BHS=BS BIH=BA BLM=BL BLR=BY BLZ=BZ BMU=BM BOL=BO BRA=BR BRB=BB BRN=BN BTN=BT BUR=BU BVT=BV BWA=BW CAF=CF CAN=CA CCK=CC CHE=CH CHL=CL CHN=CN CIV=CI CMR=CM COD=CD COG=CG COK=CK COL=CO COM=KM CPV=CV CRI=CR CRQ=CQ CUB=CU CUW=CW CXR=CX CYM=KY CYP=CY CZE=CZ DEU=DE DGA=DG DJI=DJ DMA=DM DNK=DK DOM=DO DZA=DZ ECU=EC EGY=EG ERI=ER ESH=EH ESP=ES EST=EE ETH=ET FIN=FI FJI=FJ FLK=FK FRA=FR FRO=FO FSM=FM FXX=FX GAB=GA GBR=GB GEO=GE GGY=GG GHA=GH GIB=GI GIN=GN GLP=GP GMB=GM GNB=GW GNQ=GQ GRC=GR GRD=GD GRL=GL GTM=GT GUF=GF GUM=GU GUY=GY HKG=HK HMD=HM HND=HN HRV=HR HTI=HT HUN=HU IDN=ID IMN=IM IND=IN IOT=IO IRL=IE IRN=IR IRQ=IQ ISL=IS ISR=IL ITA=IT JAM=JM JEY=JE JOR=JO JPN=JP KAZ=KZ KEN=KE KGZ=KG KHM=KH KIR=KI KNA=KN KOR=KR KWT=KW LAO=LA LBN=LB LBR=LR LBY=LY LCA=LC LIE=LI LKA=LK LSO=LS LTU=LT LUX=LU LVA=LV MAC=MO MAF=MF MAR=MA MCO=MC MDA=MD MDG=MG MDV=MV MEX=MX MHL=MH MKD=MK MLI=ML MLT=MT MMR=MM MNE=ME MNG=MN MNP=MP MOZ=MZ MRT=MR MSR=MS MTQ=MQ MUS=MU MWI=MW MYS=MY MYT=YT NAM=NA NCL=NC NER=NE NFK=NF NGA=NG NIC=NI NIU=NU NLD=NL NOR=NO NPL=NP NRU=NR NZL=NZ OMN=OM PAK=PK PAN=PA PCN=PN PER=PE PHL=PH PLW=PW PNG=PG POL=PL PRI=PR PRK=KP PRT=PT PRY=PY PSE=PS PYF=PF QAT=QA REU=RE ROM=RO ROU=RO RUS=RU RWA=RW SAU=SA SCG=CS SDN=SD SEN=SN SGP=SG SGS=GS SHN=SH SJM=SJ SLB=SB SLE=SL SLV=SV SMR=SM SOM=SO SPM=PM SRB=RS SSD=SS STP=ST SUN=SU SUR=SR SVK=SK SVN=SI SWE=SE SWZ=SZ SXM=SX SYC=SC SYR=SY TCA=TC TCD=TD TGO=TG THA=TH TJK=TJ TKL=TK TKM=TM TLS=TL TMP=TP TON=TO TTO=TT TUN=TN TUR=TR TUV=TV TWN=TW TZA=TZ UGA=UG UKR=UA UMI=UM URY=UY USA=US UZB=UZ VAT=VA VCT=VC VEN=VE VGB=VG VIR=VI VNM=VN VUT=VU WLF=WF WSM=WS XEA=EA XIC=IC XKK=XK YEM=YE YMD=YD YUG=YU ZAF=ZA ZAR=ZR ZMB=ZM ZWE=ZW ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(1848 / 7);
  return units.subarray(0, count * 7);
})();

/** Sorted. */
export const DEPRECATEDLANGS: Bytes = ((): Bytes => {
  const all =
    "aam=aas adp=dz  aue=ktz ayx=nun bgm=bcg bjd=drl ccq=rki cjr=mom cka=cmr cmk=xch coy=pij cqu=quh drh=khk drw=prs gav=dev gfx=vaj ggn=gvr gti=nyc guv=duz hrr=jal ibi=opa ilw=gal in =id  iw =he  jeg=oyb ji =yi  jw =jv  kgc=tdf kgh=kml koj=kwv krm=bmf ktr=dtp kvs=gdj kwq=yam kxe=tvd kzj=dtp kzt=dtp lii=raq lmm=rmx meg=cir mo =ro  mst=mry mwj=vaj myt=mry nad=xny ncp=kdz nnx=ngv nts=pij oun=vaj pcr=adx pmc=huw pmu=phr ppa=bfy ppr=lcq pry=prt puz=pub sca=hle skk=oyb tdu=dtp thc=tpo thx=oyb tie=ras tkk=twm tlw=weo tmp=tyj tne=kak tnf=prs tsf=taj uok=ema xba=cax xia=acn xkh=waw xsj=suj ybd=rki yma=lrr ymt=mtm yos=zom yuu=yug ";
  const units: Bytes = bytesOf(all);
  const count = Math.trunc(624 / 8);
  return units.subarray(0, count * 8);
})();

export const MOON_P0: number = (36.34041 * floatOf(0x400921fb54442d18n)) / 180;

/** 15 October 1582. */
export const CUTOVER_PAPAL: Cutover = new Cutover(0x231519, 1582);

export const KEY_TYPE_DATA: Bytes = bytesOf("keyTypeData");

export const MOON_N0: number = (318.510107 * floatOf(0x400921fb54442d18n)) / 180;

export const U_ICUDATA_ALIAS: Bytes = bytesOf("ICUDATA");

/** The locale keyword that selects a collation type. */
export const COLLATION: Bytes = bytesOf("collation");

export const META_ZONES: Bytes = bytesOf("metaZones");

export const MOON_I: number = (5.145366 * floatOf(0x400921fb54442d18n)) / 180;

/** New moons near midnight: the computed day and the day in the almanacs. */
export const NEW_MOONS: Lasting<[i32, i32][]> = [
  [-5810, -5811],
  [-5426, -5427],
  [10609, 10608],
  [15570, 15569],
  [17842, 17843],
  [20856, 20855],
  [21947, 21948],
  [36596, 36595],
];

export const SHARED_INSTANCES: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode> = pinned(
  hashMapDefault_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(),
);

/** A final value at the root, as bytes and as units. */
export const EMPTY_TRIE: Bytes = EMPTY_TRIE_TABLE;

export const STANDARD: Bytes = bytesOf("standard");

export const DST_CHECK_RANGE: number = 184 * ONE_DAY;

export const SEARCH: Bytes = bytesOf("search");

/** From 1970-01-01 00:00 to 9999-12-31 23:59. */
export const DEFAULT_PERIOD: [number, number] = [0, 253402300740000];

/** The other names of at most four letters, each with the short name. */
export const SCRIPT_ALIASES: Lasting<[Bytes, Bytes][]> = [
  [BYTES_QAAI, BYTES_ZINH],
  [BYTES_QAAC, BYTES_COPT],
  [BYTES_MIAO, BYTES_PLRD],
  [BYTES_HAN, BYTES_HANI],
  [BYTES_LAO, BYTES_LAOO],
  [BYTES_MRO, BYTES_MROO],
  [BYTES_NKO, BYTES_NKOO],
  [BYTES_VAI, BYTES_VAII],
  [BYTES_YI, BYTES_YIII],
];

export const ZONEINFO: Bytes = bytesOf("zoneinfo64");

export const LATN: Pinned<ArrayVecU89> = pinned(new ArrayVecU89(BYTES_LATN_0_0_0_0_0.slice(), 4));

export const INSTALLED_LOCALES_INSTALLED: Gc<Ref<Gc<Ref<Pinned<ResourceTable> | ThrownUErrorCode>> | null>> = new Ref<Gc<
  Ref<Pinned<ResourceTable> | ThrownUErrorCode>
> | null>(null);

export const LANG_UND: Bytes = bytesOf("und");

/** The date fields and their skeleton letters, from the smallest field to the largest. */
export const DTITVFMT_DATE_FIELDS: [[IntervalField, u8], [IntervalField, u8], [IntervalField, u8], [IntervalField, u8]] = [
  [IntervalField.Date, ch("d")],
  [IntervalField.Month, ch("M")],
  [IntervalField.Year, ch("y")],
  [IntervalField.Era, ch("G")],
];

export const PRIVATEUSE_KEY: Bytes = bytesOf("x");
