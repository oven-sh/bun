"use on demand";
import { pinned } from "../../rust/vec.ts";
import { copyOver, subarray } from "dough";

class FoldInfo implements Value {
  constructor(
    readonly codepoints: Inline<Lasting<u32[]>, 3>,
    readonly nCodepoints: u8,
  ) {}

  moved(): FoldInfo {
    return new FoldInfo(this.codepoints.slice(), this.nCodepoints);
  }
}

const RANGE_START_FLAG: u32 = 0x40000000;
const RANGE_END_FLAG: u32 = 0x80000000;
const CODEPOINT_MASK: u32 = 0xffffff;

/** Extract the raw codepoint value from a map entry. */
function rawCodepoint(entry: u32): u32 {
  return entry & CODEPOINT_MASK;
}

/**
 * Binary search over a sorted map of codepoints, supporting both single values
 * and ranges encoded with flag bits. Returns the physical index of the found
 * record (for ranges, the index of the range-start entry), or None on failure.
 *
 * This is a direct port of md4c's `md_unicode_bsearch__`.
 */
function unicodeBsearch(codepoint: u32, map: Lasting<u32[]>): usize | null {
  if (map.length === 0) return null;
  let beg: usize = 0;
  let end: usize = map.length - 1;
  while (beg <= end) {
    let pivotBeg: usize = Math.trunc((beg + end) / 2);
    let pivotEnd: usize = pivotBeg;
    // If pivot points at a range-start entry, the range-end is the next entry.
    if ((map[pivotEnd] & RANGE_START_FLAG) !== 0) pivotEnd++;
    // If pivot points at a range-end entry, the range-start is the previous entry.
    if ((map[pivotBeg] & RANGE_END_FLAG) !== 0) {
      if (pivotBeg === 0) return null;
      pivotBeg--;
    }
    const loCp = rawCodepoint(map[pivotBeg]);
    const hiCp = rawCodepoint(map[pivotEnd]);
    if (codepoint < loCp) {
      if (pivotBeg === 0) return null;
      end = pivotBeg - 1;
    } else if (codepoint > hiCp) {
      beg = pivotEnd + 1;
    } else {
      return pivotBeg;
    }
  }
  return null;
}

const FOLD_MAP_1: Lasting<u32[]> = [
  RANGE_START_FLAG | 65,
  (RANGE_END_FLAG | 90) >>> 0,
  181,
  RANGE_START_FLAG | 192,
  (RANGE_END_FLAG | 214) >>> 0,
  RANGE_START_FLAG | 216,
  (RANGE_END_FLAG | 222) >>> 0,
  RANGE_START_FLAG | 0x100,
  (RANGE_END_FLAG | 302) >>> 0,
  RANGE_START_FLAG | 306,
  (RANGE_END_FLAG | 310) >>> 0,
  RANGE_START_FLAG | 313,
  (RANGE_END_FLAG | 327) >>> 0,
  RANGE_START_FLAG | 330,
  (RANGE_END_FLAG | 374) >>> 0,
  376,
  RANGE_START_FLAG | 377,
  (RANGE_END_FLAG | 381) >>> 0,
  383,
  385,
  386,
  388,
  390,
  391,
  393,
  394,
  395,
  398,
  399,
  400,
  401,
  403,
  404,
  406,
  407,
  408,
  412,
  413,
  415,
  RANGE_START_FLAG | 416,
  (RANGE_END_FLAG | 420) >>> 0,
  422,
  423,
  425,
  428,
  430,
  431,
  433,
  434,
  435,
  437,
  439,
  440,
  444,
  452,
  453,
  455,
  456,
  458,
  RANGE_START_FLAG | 459,
  (RANGE_END_FLAG | 475) >>> 0,
  RANGE_START_FLAG | 478,
  (RANGE_END_FLAG | 494) >>> 0,
  497,
  498,
  500,
  502,
  503,
  RANGE_START_FLAG | 504,
  (RANGE_END_FLAG | 542) >>> 0,
  0x220,
  RANGE_START_FLAG | 546,
  (RANGE_END_FLAG | 562) >>> 0,
  570,
  571,
  573,
  574,
  577,
  579,
  580,
  581,
  RANGE_START_FLAG | 582,
  (RANGE_END_FLAG | 590) >>> 0,
  837,
  880,
  882,
  886,
  895,
  902,
  RANGE_START_FLAG | 904,
  (RANGE_END_FLAG | 906) >>> 0,
  908,
  910,
  911,
  RANGE_START_FLAG | 913,
  (RANGE_END_FLAG | 929) >>> 0,
  RANGE_START_FLAG | 931,
  (RANGE_END_FLAG | 939) >>> 0,
  962,
  975,
  976,
  977,
  981,
  982,
  RANGE_START_FLAG | 984,
  (RANGE_END_FLAG | 1006) >>> 0,
  1008,
  1009,
  1012,
  1013,
  1015,
  1017,
  1018,
  RANGE_START_FLAG | 1021,
  (RANGE_END_FLAG | 0x3ff) >>> 0,
  RANGE_START_FLAG | 0x400,
  (RANGE_END_FLAG | 1039) >>> 0,
  RANGE_START_FLAG | 0x410,
  (RANGE_END_FLAG | 1071) >>> 0,
  RANGE_START_FLAG | 1120,
  (RANGE_END_FLAG | 0x480) >>> 0,
  RANGE_START_FLAG | 1162,
  (RANGE_END_FLAG | 1214) >>> 0,
  1216,
  RANGE_START_FLAG | 1217,
  (RANGE_END_FLAG | 1229) >>> 0,
  RANGE_START_FLAG | 1232,
  (RANGE_END_FLAG | 1326) >>> 0,
  RANGE_START_FLAG | 1329,
  (RANGE_END_FLAG | 1366) >>> 0,
  RANGE_START_FLAG | 4256,
  (RANGE_END_FLAG | 4293) >>> 0,
  4295,
  4301,
  RANGE_START_FLAG | 5112,
  (RANGE_END_FLAG | 5117) >>> 0,
  7296,
  7297,
  7298,
  7299,
  7300,
  7301,
  7302,
  7303,
  7304,
  RANGE_START_FLAG | 7312,
  (RANGE_END_FLAG | 7354) >>> 0,
  RANGE_START_FLAG | 7357,
  (RANGE_END_FLAG | 7359) >>> 0,
  RANGE_START_FLAG | 7680,
  (RANGE_END_FLAG | 7828) >>> 0,
  7835,
  RANGE_START_FLAG | 7840,
  (RANGE_END_FLAG | 7934) >>> 0,
  RANGE_START_FLAG | 7944,
  (RANGE_END_FLAG | 7951) >>> 0,
  RANGE_START_FLAG | 7960,
  (RANGE_END_FLAG | 7965) >>> 0,
  RANGE_START_FLAG | 7976,
  (RANGE_END_FLAG | 7983) >>> 0,
  RANGE_START_FLAG | 7992,
  (RANGE_END_FLAG | 7999) >>> 0,
  RANGE_START_FLAG | 8008,
  (RANGE_END_FLAG | 8013) >>> 0,
  8025,
  8027,
  8029,
  8031,
  RANGE_START_FLAG | 8040,
  (RANGE_END_FLAG | 8047) >>> 0,
  8120,
  8121,
  8122,
  8123,
  8126,
  RANGE_START_FLAG | 8136,
  (RANGE_END_FLAG | 8139) >>> 0,
  8152,
  8153,
  8154,
  8155,
  8168,
  8169,
  8170,
  8171,
  8172,
  8184,
  8185,
  8186,
  8187,
  8486,
  8490,
  8491,
  8498,
  RANGE_START_FLAG | 8544,
  (RANGE_END_FLAG | 8559) >>> 0,
  8579,
  RANGE_START_FLAG | 9398,
  (RANGE_END_FLAG | 9423) >>> 0,
  RANGE_START_FLAG | 11264,
  (RANGE_END_FLAG | 11311) >>> 0,
  11360,
  11362,
  11363,
  11364,
  RANGE_START_FLAG | 11367,
  (RANGE_END_FLAG | 11371) >>> 0,
  11373,
  11374,
  11375,
  11376,
  11378,
  11381,
  11390,
  11391,
  RANGE_START_FLAG | 11392,
  (RANGE_END_FLAG | 11490) >>> 0,
  11499,
  11501,
  11506,
  RANGE_START_FLAG | 42560,
  (RANGE_END_FLAG | 42604) >>> 0,
  RANGE_START_FLAG | 42624,
  (RANGE_END_FLAG | 42650) >>> 0,
  RANGE_START_FLAG | 42786,
  (RANGE_END_FLAG | 42798) >>> 0,
  RANGE_START_FLAG | 42802,
  (RANGE_END_FLAG | 42862) >>> 0,
  42873,
  42875,
  42877,
  RANGE_START_FLAG | 42878,
  (RANGE_END_FLAG | 42886) >>> 0,
  42891,
  42893,
  42896,
  42898,
  RANGE_START_FLAG | 42902,
  (RANGE_END_FLAG | 42920) >>> 0,
  42922,
  42923,
  42924,
  42925,
  42926,
  42928,
  42929,
  42930,
  42931,
  RANGE_START_FLAG | 42932,
  (RANGE_END_FLAG | 42946) >>> 0,
  42948,
  42949,
  42950,
  42951,
  42953,
  42960,
  42966,
  42968,
  42997,
  RANGE_START_FLAG | 43888,
  (RANGE_END_FLAG | 43967) >>> 0,
  RANGE_START_FLAG | 65313,
  (RANGE_END_FLAG | 65338) >>> 0,
  RANGE_START_FLAG | 0x10400,
  (RANGE_END_FLAG | 66599) >>> 0,
  RANGE_START_FLAG | 66736,
  (RANGE_END_FLAG | 66771) >>> 0,
  RANGE_START_FLAG | 66928,
  (RANGE_END_FLAG | 66938) >>> 0,
  RANGE_START_FLAG | 66940,
  (RANGE_END_FLAG | 66954) >>> 0,
  RANGE_START_FLAG | 66956,
  (RANGE_END_FLAG | 66962) >>> 0,
  66964,
  66965,
  RANGE_START_FLAG | 68736,
  (RANGE_END_FLAG | 68786) >>> 0,
  RANGE_START_FLAG | 71840,
  (RANGE_END_FLAG | 71871) >>> 0,
  RANGE_START_FLAG | 93760,
  (RANGE_END_FLAG | 93791) >>> 0,
  RANGE_START_FLAG | 0x1e900,
  (RANGE_END_FLAG | 0x1e921) >>> 0,
];

const FOLD_MAP_1_DATA: Lasting<u32[]> = [
  97, 122, 956, 224, 246, 248, 254, 0x101, 303, 307, 311, 314, 328, 331, 375, 255, 378, 382, 115, 595, 387, 389, 596, 392, 598, 599, 396,
  477, 601, 603, 402, 608, 611, 617, 616, 409, 623, 626, 629, 417, 421, 0x280, 424, 643, 429, 648, 432, 650, 651, 436, 438, 658, 441, 445,
  454, 454, 457, 457, 460, 460, 476, 479, 495, 499, 499, 501, 405, 447, 505, 543, 414, 547, 563, 11365, 572, 410, 11366, 578, 0x180, 649,
  652, 583, 591, 953, 881, 883, 887, 1011, 940, 941, 943, 972, 973, 974, 945, 961, 963, 971, 963, 983, 946, 952, 966, 960, 985, 1007, 954,
  961, 952, 949, 1016, 1010, 1019, 891, 893, 1104, 1119, 1072, 1103, 1121, 1153, 1163, 1215, 1231, 1218, 1230, 1233, 1327, 1377, 1414,
  11520, 11557, 11559, 11565, 5104, 5109, 1074, 1076, 1086, 1089, 1090, 1090, 1098, 1123, 42571, 4304, 4346, 4349, 4351, 7681, 7829, 7777,
  7841, 7935, 7936, 7943, 7952, 7957, 7968, 7975, 7984, 7991, 8000, 8005, 8017, 8019, 8021, 8023, 8032, 8039, 8112, 8113, 8048, 8049, 953,
  8050, 8053, 8144, 8145, 8054, 8055, 8160, 8161, 8058, 8059, 8165, 8056, 8057, 8060, 8061, 969, 107, 229, 8526, 8560, 8575, 8580, 9424,
  9449, 11312, 11359, 11361, 619, 7549, 637, 11368, 11372, 593, 625, 592, 594, 11379, 11382, 575, 0x240, 11393, 11491, 11500, 11502, 11507,
  42561, 42605, 42625, 42651, 42787, 42799, 42803, 42863, 42874, 42876, 7545, 42879, 42887, 42892, 613, 42897, 42899, 42903, 42921, 614,
  604, 609, 620, 618, 670, 647, 669, 43859, 42933, 42947, 42900, 642, 7566, 42952, 42954, 42961, 42967, 42969, 42998, 5024, 5103, 65345,
  65370, 66600, 66639, 66776, 66811, 66967, 66977, 66979, 66993, 66995, 67001, 67003, 67004, 68800, 68850, 71872, 71903, 93792, 93823,
  0x1e922, 0x1e943,
];

const FOLD_MAP_2: Lasting<u32[]> = [
  223,
  304,
  329,
  496,
  1415,
  7830,
  7831,
  7832,
  7833,
  7834,
  7838,
  8016,
  RANGE_START_FLAG | 8064,
  (RANGE_END_FLAG | 8071) >>> 0,
  RANGE_START_FLAG | 8072,
  (RANGE_END_FLAG | 8079) >>> 0,
  RANGE_START_FLAG | 8080,
  (RANGE_END_FLAG | 8087) >>> 0,
  RANGE_START_FLAG | 8088,
  (RANGE_END_FLAG | 8095) >>> 0,
  RANGE_START_FLAG | 8096,
  (RANGE_END_FLAG | 8103) >>> 0,
  RANGE_START_FLAG | 8104,
  (RANGE_END_FLAG | 8111) >>> 0,
  8114,
  8115,
  8116,
  8118,
  8124,
  8130,
  8131,
  8132,
  8134,
  8140,
  8150,
  8164,
  8166,
  8178,
  8179,
  8180,
  8182,
  8188,
  64256,
  64257,
  64258,
  64261,
  64262,
  64275,
  64276,
  64277,
  64278,
  64279,
];

const FOLD_MAP_2_DATA: Lasting<u32[]> = [
  115, 115, 105, 775, 700, 110, 106, 780, 1381, 1410, 104, 817, 116, 776, 119, 778, 121, 778, 97, 702, 115, 115, 965, 787, 7936, 953, 7943,
  953, 7936, 953, 7943, 953, 7968, 953, 7975, 953, 7968, 953, 7975, 953, 8032, 953, 8039, 953, 8032, 953, 8039, 953, 8048, 953, 945, 953,
  940, 953, 945, 834, 945, 953, 8052, 953, 951, 953, 942, 953, 951, 834, 951, 953, 953, 834, 961, 787, 965, 834, 8060, 953, 969, 953, 974,
  953, 969, 834, 969, 953, 102, 102, 102, 105, 102, 108, 115, 116, 115, 116, 1396, 1398, 1396, 1381, 1396, 1387, 1406, 1398, 1396, 1389,
];

const FOLD_MAP_3: Lasting<u32[]> = [912, 944, 8018, 8020, 8022, 8119, 8135, 8146, 8147, 8151, 8162, 8163, 8167, 8183, 64259, 64260];

const FOLD_MAP_3_DATA: Lasting<u32[]> = [
  953, 776, 769, 965, 776, 769, 965, 787, 0x300, 965, 787, 769, 965, 787, 834, 945, 834, 953, 951, 834, 953, 953, 776, 0x300, 953, 776, 769,
  953, 776, 834, 965, 776, 0x300, 965, 776, 769, 965, 776, 834, 969, 834, 953, 102, 102, 105, 102, 102, 108,
];

/**
 * Get the Unicode case-folded version of a codepoint.
 * Returns the original codepoint wrapped in a FoldInfo if no folding is needed.
 *
 * This is a direct port of md4c's `md_get_unicode_fold_info`.
 */
export function caseFold(codepoint: u32): FoldInfo {
  // Fast path for ASCII characters.
  if (codepoint <= 127) {
    if (codepoint >= 65 && codepoint <= 90) return new FoldInfo([(codepoint + 32) >>> 0, 0, 0], 1);
    return new FoldInfo([codepoint, 0, 0], 1);
  }
  // Try each fold map in order: 1-codepoint, 2-codepoint, 3-codepoint.
  // The data arrays are indexed by: physical_index * n_codepoints.
  // No mapping found -- map the codepoint to itself.
  const foldFromMap =
    caseFoldFromMap(FOLD_MAP_1, FOLD_MAP_1_DATA, codepoint, 1) ?? caseFoldFromMap(FOLD_MAP_2, FOLD_MAP_2_DATA, codepoint, 2);
  return (foldFromMap ?? caseFoldFromMap(FOLD_MAP_3, FOLD_MAP_3_DATA, codepoint, 3) ?? pinned(new FoldInfo([codepoint, 0, 0], 1))).moved();
}

function caseFoldFromMap<N extends Exact<number>>(
  map: Lasting<u32[]>,
  data: Lasting<u32[]>,
  codepoint: u32,
  n: N,
): Pinned<FoldInfo> | null {
  const index = unicodeBsearch(codepoint, map);
  if (index === null) return null;
  const dataOffset = index * n;
  const result = pinned(new FoldInfo([0, 0, 0], n));
  // Copy the base codepoints from the data table.
  copyOver(result.codepoints, 0, subarray(data, dataOffset, dataOffset + n));
  // If the codepoint doesn't exactly match the map entry, we are
  // inside a range and need to adjust the first output codepoint.
  const mapCp = rawCodepoint(map[index]);
  if (mapCp !== codepoint) {
    if ((mapCp + 1) >>> 0 === result.codepoints[0]) {
      // Alternating type of the range.
      // e.g. 0x0100->0x0101, 0x0101->0x0101, 0x0102->0x0103, ...
      result.codepoints[0] = (codepoint + ((codepoint & 1) === (mapCp & 1) ? 1 : 0)) >>> 0;
    } else {
      // Range-to-range mapping: offset from range start.
      result.codepoints[0] = (result.codepoints[0] + ((codepoint - mapCp) >>> 0)) >>> 0;
    }
  }
  return result;
}
