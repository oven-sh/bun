// Greek and Lithuanian change their case in their own ways.
import { isCasedBeside, toLowerCase, toUpperCase } from "../../engine/unicode/case.ts";

const BASES = "ΑΕΗΙΟΡΥΩϒ", VOWELS = "ΑΕΗΙΟΥΩ", ACCENTS = "\u0300\u0301\u0302\u0303\u0311\u0342", DROPPED = "\u0304\u0306\u0313\u0314\u0343";
const ACCENT = 1, DOTS = 2, DOTS_APART = 8;
/** From 48 on: 8 times the place in `BASES`, and what is on it. 4 is an iota. */
const MODERN = "1 9AI Q aiK                         Jb19AIc                         JbQai    qr";
const ANCIENT =
  "0011111100111111889999  889999  @@AAAAAA@@AAAAAAHHIIIIIIHHIIIIIIPPQQQQ  PPQQQQ  ``aaaaaa ` a a ahhiiiiiihhiiiiii1199AAIIQQaaii  " +
  "4455555544555555DDEEEEEEDDEEEEEEllmmmmmmllmmmmmm00545 1500114 H   EDE AE99AAD   HHKK  IKHHII    ``ccXXac``aaX     mlm imQQiil   ";

/** Below 0 if it has no parts */
function partsOf(c: int): int {
  const code = c >= 0x1f00 && c < 0x2000 ? ANCIENT.charCodeAt(c - 0x1f00) : c >= 0x386 && c <= 0x3d4 ? MODERN.charCodeAt(c - 0x386) : c === 0x2126 ? 104 : 32;
  return code - 48;
}

function isPlainLetter(c: int): boolean {
  if (c < 0x388) return c >= 0x370 && "ͰͱͲͳͶͷͺͻͼͽͿ".includes(String.fromCharCode(c));
  return c < 0x400 && c !== 0x38b && c !== 0x38d && c !== 0x3a2 && c !== 0x3f6 && (c < 0x3e2 || c > 0x3ef);
}

export function $greekInCapitals(s: string): string {
  let out = "", before = "";
  for (let i = 0; i < s.length; ) {
    const c = s.charCodeAt(i), parts = partsOf(c), from = i++;
    if (parts < 0 && !isPlainLetter(c)) {
      if (c >= 0xd800 && c < 0xdc00 && i < s.length) i++;
      out += toUpperCase(s.slice(from, i));
      before = "";
      continue;
    }
    const base = parts >= 0 ? BASES[parts >> 3] : c === 0x37a ? s[from] : toUpperCase(s[from]), isVowel = VOWELS.includes(base) && c !== 0x2126;
    const takesDots = base === "Ι" || base === "Υ";
    let on = Math.max(parts, 0) & 7, iotas = on >> 2;
    if (takesDots && before !== "") on |= before === "made" ? DOTS : DOTS_APART;
    for (; i < s.length; i++) {
      const mark = s[i];
      if (mark === "\u0345") iotas++;
      else if (mark === "\u0308" || mark === "\u0344") on |= mark === "\u0308" ? DOTS_APART : DOTS_APART | ACCENT;
      else if (ACCENTS.includes(mark)) on |= ACCENT;
      else if (!DROPPED.includes(mark)) break;
    }
    const isMade = parts >= 0 && (parts & ACCENT) !== 0;
    before = !isVowel || (on & (ACCENT | DOTS)) !== ACCENT ? "" : isMade ? "made" : "written";
    const isOr = base === "Η" && (on & ACCENT) !== 0 && iotas === 0 && !isCasedBeside(s, from, -1) && !isCasedBeside(s, i - 1, 1);
    if (isOr) out += isMade ? "Ή" : "Η";
    else out += (on & DOTS) !== 0 && takesDots ? (base === "Ι" ? "Ϊ" : "Ϋ") : base;
    if ((on & DOTS) !== 0 ? !takesDots : (on & DOTS_APART) !== 0) out += "\u0308";
    if (isOr && !isMade) out += "\u0301";
    out += "Ι".repeat(iotas);
  }
  return out;
}

function isAbove(c: int): boolean {
  return (c >= 0x300 && c <= 0x314) || (c >= 0x33d && c <= 0x344) || (c >= 0x363 && c <= 0x36f) || "\u0346\u034a\u034b\u034c\u0350\u0351\u0352\u0357\u035b".includes(String.fromCharCode(c));
}

/** The first beside `at` that is no mark, or one above. It is only known of the common marks. */
function nextThatCounts(s: string, at: int, step: int): int {
  let i = at + step;
  while (i >= 0 && i < s.length && s.charCodeAt(i) >= 0x315 && s.charCodeAt(i) < 0x363 && s.charCodeAt(i) !== 0x34f && !isAbove(s.charCodeAt(i))) i += step;
  const c = i >= 0 && i < s.length ? s.charCodeAt(i) : 0;
  check(c < 0x483 || (c >= 0x1e00 && c < 0x20d0) || (c >= 0x2100 && c < 0x2c80));
  return c;
}

export function $lithuanianInCapitals(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) if (s[i] !== "\u0307" || !"ijįɉɨʝʲϳіјḭịⁱⅈⅉⱼ".includes(String.fromCharCode(nextThatCounts(s, i, -1)))) out += s[i];
  return toUpperCase(out);
}

export function $lithuanianInSmall(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const at = "ÌÍĨ".indexOf(s[i]);
    out += at >= 0 ? "i\u0307" + "\u0300\u0301\u0303"[at] : "IJĮ".includes(s[i]) && isAbove(nextThatCounts(s, i, 1)) ? s[i] + "\u0307" : s[i];
  }
  return toLowerCase(out);
}
