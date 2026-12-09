"use on demand";
import { Buf, listed, zeros } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiHexDigit, isAsciiLetter, kept } from "../../rust/bytes.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { Vec } from "../../rust/vec.ts";
import { ch } from "dough";
import { hexDigitValue, itoa } from "../bun-core/fmt.ts";
import { encodeWtf8Rune, utf8ByteSequenceLength } from "../bun-core/index.ts";
import { isUnicodeSpaceSeparator } from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import { StringHashMap } from "../collections/array-hash-map.ts";
import { atomicU32Default } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { lookup } from "./entity.ts";
import { TextType } from "./types.ts";
import { OfU32 } from "../sema/atom.ts";

const DECODE_UTF8_TABLE: Bytes = listed([0, 0, 0, 0]);

/** Check if a byte is ASCII whitespace (space, tab, LF, CR, FF, VT). */
export function isWhitespace(c: u8): boolean {
  "use inline";
  switch (c) {
    case 32:
    case 9:
    case 10:
    case 13:
    case 12:
    case 11:
      return true;
    default:
      return false;
  }
}

/** `line` without the spaces and tabs at its end. */
export function trimBlankEnd(line: Bytes): Bytes {
  for (;;) {
    if (!(line.length >= 1 && (line[line.length - 1] === ch(" ") || line[line.length - 1] === 9))) break;
    const rest = cut(line, 0, line.length - 1);
    line = rest;
  }
  return line;
}

/** Check if a byte is a blank character (space or tab). */
export function isBlank(c: u8): boolean {
  "use inline";
  return c === ch(" ") || c === 9;
}

/** Check if a byte can separate the parts of an HTML tag (space, tab or line break). */
export function isBlankOrNewline(c: u8): boolean {
  "use inline";
  if (c === 32 || c === 9 || c === 10 || c === 13) return true;
  return false;
}

/** Check if a byte is a newline (CR or LF). */
export function isNewline(c: u8): boolean {
  "use inline";
  return c === 10 || c === 13;
}

/** Check if byte is ASCII alphanumeric. */
export function isAlphaNum(c: u8): boolean {
  return isAsciiAlphanumeric(c);
}

/** Check if byte is ASCII alpha. */
export function isAlpha(c: u8): boolean {
  return isAsciiLetter(c);
}

/** Check if byte is ASCII digit. */
export function helpersIsDigit(c: u8): boolean {
  return isAsciiDigit(c);
}

/**
 * Check if a Unicode codepoint is whitespace per CommonMark spec.
 * This includes ASCII whitespace + Unicode Zs category.
 */
export function isUnicodeWhitespace(codepoint: u32): boolean {
  if (codepoint < 128) return isWhitespace(codepoint & 255);
  return isUnicodeSpaceSeparator(codepoint);
}

/** Check if a Unicode codepoint is punctuation per CommonMark spec. */
export function isUnicodePunctuation(codepoint: u32): boolean {
  "use inline";
  if (codepoint < 128) return helpersIsAsciiPunctuation(codepoint);
  // Unicode categories Pc, Pd, Pe, Pf, Pi, Po, Ps, Sc, Sk, Sm, So
  return isUnicodePunctuationExtended(codepoint);
}

/** Check if byte is ASCII punctuation per CommonMark spec. */
export function helpersIsAsciiPunctuation(c: u8): boolean {
  switch (c) {
    case 33:
    case 34:
    case 35:
    case 36:
    case 37:
    case 38:
    case 39:
    case 40:
    case 41:
    case 42:
    case 43:
    case 44:
    case 45:
    case 46:
    case 47:
    case 58:
    case 59:
    case 60:
    case 61:
    case 62:
    case 63:
    case 64:
    case 91:
    case 92:
    case 93:
    case 94:
    case 95:
    case 96:
    case 123:
    case 124:
    case 125:
    case 126:
      return true;
    default:
      return false;
  }
}

/**
 * Extended Unicode punctuation check (non-ASCII).
 * Unicode general "P" and "S" categories, matching md4c's punct map.
 */
function isUnicodePunctuationExtended(codepoint: u32): boolean {
  "use inline";
  for (const range of UNICODE_PUNCTUATION_RANGES) {
    if (codepoint >= range[0] && codepoint <= range[1]) return true;
    if (codepoint < range[0]) return false;
  }
  return false;
}

class LineIndentation implements Value {
  constructor(
    readonly indent: u32,
    readonly off: u32,
  ) {}
}

/**
 * Get the indentation of a line starting from `off`, counting spaces and tabs.
 * Returns the indent width and advances `off` past the whitespace.
 */
export function lineIndentation(text: Bytes, totalIndent: u32, offStart: u32): LineIndentation {
  let off: u32 = offStart;
  let indent: u32 = 0;
  while (off < text.length && isBlank(text[off])) {
    if (text[off] === 9) indent = (Math.trunc(((((totalIndent + indent) >>> 0) + 4) >>> 0) / 4) * 4 - totalIndent) >>> 0;
    else indent = (indent + 1) >>> 0;
    off = (off + 1) >>> 0;
  }
  return new LineIndentation(indent, off);
}

class Utf8DecodeResult implements Value {
  constructor(
    readonly codepoint: u32,
    readonly len: u8,
  ) {}
}

/**
 * Decode a UTF-8 codepoint from the text at the given offset.
 * Returns the codepoint and the number of bytes consumed.
 */
export function decodeUtf8(text: Bytes, off: usize): Utf8DecodeResult {
  if (off >= text.length) return new Utf8DecodeResult(0, 1);
  const b = text[off];
  if (b < 128) return new Utf8DecodeResult(b, 1);
  const seqLen = utf8ByteSequenceLength(b);
  if (seqLen === 0) return new Utf8DecodeResult(65533, 1);
  const remaining = text.length - off;
  if (remaining < seqLen) return new Utf8DecodeResult(65533, 1);
  const buf = kept(DECODE_UTF8_TABLE);
  buf.set(cut(text, off, off + seqLen));
  const cp = decodeWtf8RuneT<u32, typeof OfU32>(buf, seqLen, 65533, OfU32);
  return new Utf8DecodeResult(cp, seqLen);
}

/**
 * Decode the UTF-8 codepoint ending just before position `off` (i.e. the
 * codepoint whose last byte is at `text[off - 1]`).
 * Returns the codepoint and the number of bytes it occupies.
 */
export function decodeUtf8Backward(text: Bytes, off: usize): Utf8DecodeResult {
  if (off === 0 || off > text.length) return new Utf8DecodeResult(0, 1);
  const last = text[off - 1];
  if (last < 128) return new Utf8DecodeResult(last, 1);
  // Walk back over continuation bytes (10xxxxxx)
  let start: usize = off - 1;
  while (start > 0 && (text[start] & 192) === 128) start--;
  const r = decodeUtf8(text, start);
  return new Utf8DecodeResult(r.codepoint, r.len);
}

/** Encode a Unicode codepoint as UTF-8. */
export function encodeUtf8(codepoint: u32, buf: Bytes): u8 {
  return encodeWtf8Rune(buf, codepoint) & 255;
}

/** Skip UTF-8 BOM if present at the start of the text. */
export function skipUtf8Bom(text: Bytes): Bytes {
  "use inline";
  if (text.length >= 3 && text[0] === 239 && text[1] === 187 && text[2] === 191) return cut(text, 3);
  return text;
}

/**
 * Find an HTML entity starting at `start` (which must point to '&').
 * Returns the end position (one past the ';') or null if no valid entity found.
 */
export function findEntity(content: Bytes, start: usize): usize | null {
  if (start + 2 >= content.length) return null;
  // Numeric entity
  if (content[start + 1] === ch("#")) {
    let pos: usize = start + 2;
    if (pos < content.length && (content[pos] === ch("x") || content[pos] === ch("X"))) {
      // Hex
      pos++;
      const digitStart = pos;
      while (pos < content.length && isAsciiHexDigit(content[pos]) && pos - digitStart < 6) pos++;
      if (pos > digitStart && pos < content.length && content[pos] === ch(";")) return pos + 1;
    } else {
      // Decimal
      const digitStart = pos;
      while (pos < content.length && helpersIsDigit(content[pos]) && pos - digitStart < 7) pos++;
      if (pos > digitStart && pos < content.length && content[pos] === ch(";")) return pos + 1;
    }
    return null;
  }
  // Named entity
  let pos: usize = start + 1;
  if (pos < content.length && isAlpha(content[pos])) {
    pos++;
    while (pos < content.length && isAlphaNum(content[pos]) && pos - start < 48) pos++;
    if (pos < content.length && content[pos] === ch(";") && lookup(cut(content, start, pos + 1)) !== null) return pos + 1;
  }
  return null;
}

const UNICODE_PUNCTUATION_RANGES: Lasting<[u32, u32][]> = [
  [161, 169],
  [171, 172],
  [174, 177],
  [180, 180],
  [182, 184],
  [187, 187],
  [191, 191],
  [215, 215],
  [247, 247],
  [706, 709],
  [722, 735],
  [741, 747],
  [749, 749],
  [751, 767],
  [885, 885],
  [894, 894],
  [900, 901],
  [903, 903],
  [1014, 1014],
  [1154, 1154],
  [1370, 1375],
  [1417, 1418],
  [1421, 1423],
  [1470, 1470],
  [1472, 1472],
  [1475, 1475],
  [1478, 1478],
  [1523, 1524],
  [1542, 1551],
  [1563, 1563],
  [1565, 1567],
  [1642, 1645],
  [1748, 1748],
  [1758, 1758],
  [1769, 1769],
  [1789, 1790],
  [1792, 1805],
  [2038, 2041],
  [2046, 0x7ff],
  [2096, 2110],
  [2142, 2142],
  [2184, 2184],
  [2404, 2405],
  [2416, 2416],
  [2546, 2547],
  [2554, 2555],
  [2557, 2557],
  [2678, 2678],
  [2800, 2801],
  [2928, 2928],
  [3059, 3066],
  [3191, 3191],
  [3199, 3199],
  [3204, 3204],
  [3407, 3407],
  [3449, 3449],
  [3572, 3572],
  [3647, 3647],
  [3663, 3663],
  [3674, 3675],
  [3841, 3863],
  [3866, 3871],
  [3892, 3892],
  [3894, 3894],
  [3896, 3896],
  [3898, 3901],
  [3973, 3973],
  [4030, 4037],
  [4039, 4044],
  [4046, 4058],
  [4170, 4175],
  [4254, 4255],
  [4347, 4347],
  [4960, 4968],
  [5008, 5017],
  [0x1400, 0x1400],
  [5741, 5742],
  [5787, 5788],
  [5867, 5869],
  [5941, 5942],
  [6100, 6102],
  [6104, 6107],
  [0x1800, 6154],
  [6464, 6464],
  [6468, 6469],
  [6622, 6655],
  [6686, 6687],
  [6816, 6822],
  [6824, 6829],
  [6990, 6991],
  [7002, 7018],
  [7028, 7039],
  [7164, 7167],
  [7227, 7231],
  [7294, 7295],
  [7360, 7367],
  [7379, 7379],
  [8125, 8125],
  [8127, 8129],
  [8141, 8143],
  [8157, 8159],
  [8173, 8175],
  [8189, 8190],
  [0x2010, 8231],
  [8240, 8286],
  [8314, 8318],
  [8330, 8334],
  [8352, 8385],
  [0x2100, 8449],
  [8451, 8454],
  [8456, 8457],
  [8468, 8468],
  [8470, 8472],
  [8478, 8483],
  [8485, 8485],
  [8487, 8487],
  [8489, 8489],
  [8494, 8494],
  [8506, 8507],
  [8512, 8516],
  [8522, 8525],
  [8527, 8527],
  [8586, 8587],
  [8592, 9257],
  [9280, 9290],
  [9372, 9449],
  [9472, 10101],
  [10132, 11123],
  [11126, 11263],
  [11493, 11498],
  [11513, 11516],
  [11518, 11519],
  [11632, 11632],
  [11776, 11822],
  [11824, 11869],
  [11904, 11929],
  [11931, 12019],
  [12032, 12245],
  [12272, 12287],
  [12289, 12292],
  [12296, 12320],
  [12336, 12336],
  [12342, 12343],
  [12349, 12351],
  [12443, 12444],
  [12448, 12448],
  [12539, 12539],
  [12688, 12689],
  [12694, 12703],
  [12736, 12773],
  [12783, 12783],
  [12800, 12830],
  [12842, 12871],
  [12880, 12880],
  [12896, 12927],
  [12938, 12976],
  [12992, 13311],
  [19904, 19967],
  [42128, 42182],
  [42238, 42239],
  [42509, 42511],
  [42611, 42611],
  [42622, 42622],
  [42738, 42743],
  [42752, 42774],
  [42784, 42785],
  [42889, 42890],
  [43048, 43051],
  [43062, 43065],
  [43124, 43127],
  [43214, 43215],
  [43256, 43258],
  [43260, 43260],
  [43310, 43311],
  [43359, 43359],
  [43457, 43469],
  [43486, 43487],
  [43612, 43615],
  [43639, 43641],
  [43742, 43743],
  [43760, 43761],
  [43867, 43867],
  [43882, 43883],
  [44011, 44011],
  [64297, 64297],
  [64434, 64466],
  [64830, 64847],
  [64912, 64913],
  [64968, 64975],
  [65020, 65023],
  [65040, 65049],
  [65072, 65106],
  [65108, 65126],
  [65128, 65131],
  [65281, 65295],
  [65306, 65312],
  [65339, 65344],
  [65371, 65381],
  [65504, 65510],
  [65512, 65518],
  [65532, 65533],
  [0x10100, 65794],
  [65847, 65855],
  [65913, 65929],
  [65932, 65934],
  [65936, 65948],
  [65952, 65952],
  [66000, 66044],
  [66463, 66463],
  [66512, 66512],
  [66927, 66927],
  [67671, 67671],
  [67703, 67704],
  [67871, 67871],
  [67903, 67903],
  [68176, 68184],
  [68223, 68223],
  [68296, 68296],
  [68336, 68342],
  [68409, 68415],
  [68505, 68508],
  [68974, 68974],
  [69006, 69007],
  [69293, 69293],
  [69328, 69336],
  [69461, 69465],
  [69510, 69513],
  [69703, 69709],
  [69819, 69820],
  [69822, 69825],
  [69952, 69955],
  [70004, 70005],
  [70085, 70088],
  [70093, 70093],
  [70107, 70107],
  [70109, 70111],
  [70200, 70205],
  [70313, 70313],
  [70612, 70613],
  [70615, 70616],
  [70731, 70735],
  [70746, 70747],
  [70749, 70749],
  [70854, 70854],
  [71105, 71127],
  [71233, 71235],
  [71264, 71276],
  [71353, 71353],
  [71484, 71487],
  [71739, 71739],
  [72004, 72006],
  [72162, 72162],
  [72255, 72262],
  [72346, 72348],
  [72350, 72354],
  [72448, 72457],
  [72673, 72673],
  [72769, 72773],
  [72816, 72817],
  [73463, 73464],
  [73539, 73551],
  [73685, 73713],
  [73727, 73727],
  [74864, 74868],
  [77809, 77810],
  [92782, 92783],
  [92917, 92917],
  [92983, 92991],
  [92996, 92997],
  [93549, 93551],
  [93847, 93850],
  [94178, 94178],
  [0x1bc9c, 0x1bc9c],
  [0x1bc9f, 0x1bc9f],
  [0x1cc00, 0x1ccef],
  [0x1ccfa, 0x1ccfc],
  [0x1cd00, 0x1ceb3],
  [0x1ceba, 0x1ced0],
  [0x1cee0, 0x1cef0],
  [0x1cf50, 0x1cfc3],
  [0x1d000, 0x1d0f5],
  [0x1d100, 0x1d126],
  [0x1d129, 0x1d164],
  [0x1d16a, 0x1d16c],
  [0x1d183, 0x1d184],
  [0x1d18c, 0x1d1a9],
  [0x1d1ae, 0x1d1ea],
  [0x1d200, 0x1d241],
  [0x1d245, 0x1d245],
  [0x1d300, 0x1d356],
  [0x1d6c1, 0x1d6c1],
  [0x1d6db, 0x1d6db],
  [0x1d6fb, 0x1d6fb],
  [0x1d715, 0x1d715],
  [0x1d735, 0x1d735],
  [0x1d74f, 0x1d74f],
  [0x1d76f, 0x1d76f],
  [0x1d789, 0x1d789],
  [0x1d7a9, 0x1d7a9],
  [0x1d7c3, 0x1d7c3],
  [0x1d800, 0x1d9ff],
  [0x1da37, 0x1da3a],
  [0x1da6d, 0x1da74],
  [0x1da76, 0x1da83],
  [0x1da85, 0x1da8b],
  [0x1e14f, 0x1e14f],
  [0x1e2ff, 0x1e2ff],
  [0x1e5ff, 0x1e5ff],
  [0x1e95e, 0x1e95f],
  [0x1ecac, 0x1ecac],
  [0x1ecb0, 0x1ecb0],
  [0x1ed2e, 0x1ed2e],
  [0x1eef0, 0x1eef1],
  [0x1f000, 0x1f02b],
  [0x1f030, 0x1f093],
  [0x1f0a0, 0x1f0ae],
  [0x1f0b1, 0x1f0bf],
  [0x1f0c1, 0x1f0cf],
  [0x1f0d1, 0x1f0f5],
  [0x1f10d, 0x1f1ad],
  [0x1f1e6, 0x1f202],
  [0x1f210, 0x1f23b],
  [0x1f240, 0x1f248],
  [0x1f250, 0x1f251],
  [0x1f260, 0x1f265],
  [0x1f300, 0x1f6d8],
  [0x1f6dc, 0x1f6ec],
  [0x1f6f0, 0x1f6fc],
  [0x1f700, 0x1f7d9],
  [0x1f7e0, 0x1f7eb],
  [0x1f7f0, 0x1f7f0],
  [0x1f800, 0x1f80b],
  [0x1f810, 0x1f847],
  [0x1f850, 0x1f859],
  [0x1f860, 0x1f887],
  [0x1f890, 0x1f8ad],
  [0x1f8b0, 0x1f8bb],
  [0x1f8c0, 0x1f8c1],
  [0x1f8d0, 0x1f8d8],
  [0x1f900, 0x1fa57],
  [0x1fa60, 0x1fa6d],
  [0x1fa70, 0x1fa7c],
  [0x1fa80, 0x1fa8a],
  [0x1fa8e, 0x1fac6],
  [0x1fac8, 0x1fac8],
  [0x1facd, 0x1fadc],
  [0x1fadf, 0x1faea],
  [0x1faef, 0x1faf8],
  [0x1fb00, 0x1fb92],
  [0x1fb94, 0x1fbef],
  [0x1fbfa, 0x1fbfa],
];

/** Parse a numeric character reference (&#DDD; or &#xHHH;) and return the codepoint. */
function parseEntityCodepoint(entityText: Bytes): u32 | null {
  if (entityText.length < 4 || entityText[0] !== ch("&") || entityText[1] !== ch("#")) return null;
  let cp: u32 = 0;
  if (entityText[2] === ch("x") || entityText[2] === ch("X")) {
    for (let i = 3; i < entityText.length; i++) {
      const ec = entityText[i];
      if (ec === ch(";")) break;
      // md4c is lenient on bad hex (`_ => 0`) — preserve via .unwrap_or(0).
      cp = ((Math.imul(cp, 16) >>> 0) + (hexDigitValue(ec) ?? 0)) >>> 0;
    }
  } else {
    for (let i = 2; i < entityText.length; i++) {
      const ec = entityText[i];
      if (ec === ch(";")) break;
      cp = ((Math.imul(cp, 10) >>> 0) + ((ec - ch("0")) & 255)) >>> 0;
    }
  }
  if (cp === 0 || cp > 0x10ffff || (cp >= 55296 && cp <= 57343)) cp = 65533;
  return cp;
}

/**
 * Decode an HTML entity to raw UTF-8 bytes.
 * Returns decoded bytes as a slice of `out`, or null for unknown entities.
 */
export function decodeEntityToUtf8(entityText: Bytes, out: Bytes): Bytes | null {
  const cp = parseEntityCodepoint(entityText);
  if (cp !== null) {
    const len = encodeUtf8(cp, cut(out, 0, 4));
    return cut(out, 0, len);
  }
  const codepoints = lookup(entityText);
  if (codepoints !== null) {
    const len = encodeUtf8(codepoints[0], cut(out, 0, 4));
    if (codepoints[1] !== 0) {
      const tmp = zeros(4);
      const len2 = encodeUtf8(codepoints[1], tmp);
      out.set(cut(tmp, 0, len2), len);
      return cut(out, 0, len + len2);
    }
    return cut(out, 0, len);
  }
  return null;
}

/**
 * Generate a GitHub-compatible slug from text content.
 * Modifies text_buf in-place. Uses slug_counts for -N deduplication.
 */
function generateSlug(textBuf: Pinned<Buf>, slugCounts: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>): Bytes {
  const textLen = textBuf.length;
  let outLen: usize = 0;
  let prevHyphen: boolean = true;
  for (let idx = 0; idx < textLen; idx++) {
    const c = textBuf.room[idx];
    if (c >= ch("A") && c <= ch("Z")) {
      textBuf.room[outLen] = (c + 32) & 255;
      outLen++;
      prevHyphen = false;
    } else if ((c >= ch("a") && c <= ch("z")) || (c >= ch("0") && c <= ch("9"))) {
      textBuf.room[outLen] = c;
      outLen++;
      prevHyphen = false;
    } else if (c === ch("-") || c === ch(" ")) {
      if (!prevHyphen) {
        textBuf.room[outLen] = ch("-");
        outLen++;
        prevHyphen = true;
      }
    }
  }
  while (outLen > 0 && textBuf.room[outLen - 1] === ch("-")) outLen--;
  const gop = slugCounts.getOrPutVec<u32, 0>(cut(textBuf.room, 0, outLen), atomicU32Default);
  if (!gop.foundExisting) return cut(textBuf.room, 0, outLen);
  const count = (aimed<u32>(gop.valuePtr) + 1) >>> 0;
  aim<u32>(gop.valuePtr, count);
  textBuf.truncate(outLen);
  textBuf.push(ch("-"));
  textBuf.add(itoa<u32>(count));
  return textBuf.bytes();
}

/**
 * Shared heading-ID state used by all renderers (HTML, React AST, JS callbacks).
 * Tracks whether we're inside a heading, accumulates text for slug generation,
 * and deduplicates slugs via a count map.
 */
export class HeadingIdTracker implements Value {
  constructor(
    readonly enabled: boolean,
    public inHeading: boolean,
    readonly textBuf: Inline<Pinned<Buf>>,
    readonly slugCounts: Inline<Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>>,
  ) {}

  static init(enabled: boolean): HeadingIdTracker {
    "use inline";
    return new HeadingIdTracker(enabled, /* inHeading */ false, new Buf(), /* slugCounts */ StringHashMap.default2(OfBytes3));
  }

  /** Call on entering a heading block. */
  enterHeading(this: Pinned<HeadingIdTracker>): void {
    "use inline";
    if (this.enabled) this.inHeading = true;
  }

  /**
   * Call from text callback to accumulate text for slug.
   * No-op if not inside a heading or disabled.
   */
  trackText(this: Pinned<HeadingIdTracker>, textType: TextType, content: Bytes): void {
    if (!this.inHeading) return;
    switch (textType) {
      case TextType.NullChar:
        this.textBuf.addShort(0xbdbfefn, 3);
        return;
      case TextType.Br:
      case TextType.Softbr:
        this.textBuf.push(ch(" "));
        // skip HTML tags in slug
        return;
      case TextType.Html:
        return;
      case TextType.Entity: {
        const buf = zeros(8);
        const decoded = decodeEntityToUtf8(content, buf);
        if (decoded !== null) {
          this.textBuf.add(decoded);
          return;
        }
        this.textBuf.add(content);
        return;
      }
      default:
        this.textBuf.add(content);
        return;
    }
  }

  /** Call on leaving a heading block. Returns slug (valid until clear_after_heading). */
  leaveHeading(this: Pinned<HeadingIdTracker>): Bytes | null {
    "use inline";
    if (!this.enabled) return null;
    this.inHeading = false;
    return generateSlug(this.textBuf, this.slugCounts);
  }

  /** Call after using the slug to reset text buffer. */
  clearAfterHeading(this: Pinned<HeadingIdTracker>): void {
    this.textBuf.length = 0;
  }
}
