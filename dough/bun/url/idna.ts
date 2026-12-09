"use dough";
// UTS #46, nontransitional and without the rules of STD3
import { asciiLower } from "dough";
import { toLowerCase, toUpperCase } from "../../engine/unicode/case.ts";
import { CharSet } from "../../engine/unicode/charset.ts";
import { isVirama, normalize } from "../../engine/unicode/normalize.ts";
import { CodeMap } from "../../engine/unicode/packed.ts";
import { findProperty, propertySet } from "../../engine/unicode/properties.ts";
import { fromPunycode, MOST_ENCODED, toPunycode } from "./punycode.ts";
import { isPlainAscii } from "./sets.ts";

const JOINS_NEXT =
  "620 626 628 62a-62e 633-63f 641-647 649-64a 66e-66f 679-687 69a-6bf 6c1-6c2 6cc 6ce 6d0-6d1 6fa-6fc 6ff 712-714 71a-71d 71f-727 " +
  "729 72b 72d-72e 74e-758 75c-76a 76d-770 772 775-777 77a-77f 7ca-7ea 841-845 848 84a-853 855 860 862-865 868 886 889-88d 8a0-8a9 " +
  "8af-8b0 8b3-8b8 8ba-8c8 1807 1820-1878 1887-18a8 18aa a840-a872 10ac0-10ac4 10acd 10ad3-10adc 10ade-10ae0 10aeb-10aee 10b80 " +
  "10b82 10b86-10b88 10b8a-10b8b 10b8d 10b90 10bad-10bae 10d00-10d21 10d23 10f30-10f32 10f34-10f44 10f51-10f53 10f70-10f73 " +
  "10f76-10f81 10fb0 10fb2-10fb3 10fb8 10fbb-10fbc 10fbe-10fbf 10fc1 10fc4 10fca-10fcb 1e922-1e943";
const JOINS_LAST =
  "620 622-63f 641-64a 66e-66f 671-673 679-6d3 6d5 6ee-6ef 6fa-6fc 6ff 710 712-72f 74d-77f 7ca-7ea 840-858 860 862-865 867-882 886 " +
  "889-88e 8a0-8ac 8ae-8c8 1807 1820-1878 1887-18a8 18aa a840-a871 10ac0-10ac5 10ac7 10ac9-10aca 10ace-10ad6 10ad8-10ae1 10ae4 " +
  "10aeb-10aef 10b80-10b91 10ba9-10bae 10d01-10d23 10f30-10f44 10f51-10f54 10f70-10f81 10fb0 10fb2-10fb6 10fb8-10fbf 10fc1-10fc4 " +
  "10fc9-10fca 1e922-1e943";
const NEUTRAL =
  "21-2d 3b-60 7b-d7 f7 2b9-2ba 2c2-2cf 2d2-2ed 2ef-2ff 375 3f6 58a-58f 606-607 609-60a 60c 60e-60f 66a 6de 6e9 7f6-7f9 9f2-9f3 9fb " +
  "af1 bf3-bfa c78-c7e e3f f3a-f3d 1390-1399 1400 169b-169c 17db 17f0-180a 1940-1945 19de-19ff 200c-200d 2010-20c0 2104-214d " +
  "218a-2335 237b-2394 2396-26ab 26ad-27ff 2900-2bff 2ce5-2cea 2cf9-2cff 2e00-3001 3003-3004 3008-3020 3030 3037 303d-303f 30a0 " +
  "30fb 31c0-31e3 4dc0-4dff a490-a4c6 a60d-a60f a673 a67e-a67f a700-a721 a788 a828-a82b a838-a839 a874-a877 ab6a-ab6b fd3e-fdff " +
  "fe45-fe46 10101 10140-1018c 10190-101a0 1091f 10b39-10b3f 11052-11065 11660-1166c 11fd5-11ff1 16fe2 1d1e9-1d241 1d245 " +
  "1d300-1d356 1e2ff 1eef0-1f12f 1f16d-1f16f 1f1ad 1f260-1fbca";
const LEFTWARD =
  "5be 5c0 5c3 5c6 5d0-5f4 608 60b 60d 61b-64a 66d-66f 671-6d5 6e5-6e6 6ee-6ef 6fa-710 712-72f 74d-7a5 7b1-7ea 7f4-7f5 7fa 7fe-815 " +
  "81a 824 828 830-858 85e-88f 8a0-8c9 fbb2-fbc2 fe73 10800-1091b 10920-10a00 10a10-10a35 10a40-10ae4 10aeb-10b35 10b40-10d23 " +
  "10d4a-10d65 10d6f-10d8f 10e80-10ea9 10ead-10ec7 10f00-10f45 10f51-10f81 10f86-10ff6 1e800-1e8cf 1e922-1e943 1e94b-1ed3d";
const ARABIC_DIGIT = "660-669 66b-66c 10d30-10d49 10e60-10e7e";
const DIGIT = "30-39 6f0-6f9 102e1-102fb";
const PREFIX = "xn--";
const MOST = 1 << 24;
const NON_JOINER = 0x200c;
const JOINER = 0x200d;

function setOf(ranges: string): CharSet {
  const set = new CharSet([]);
  for (const range of ranges.split(" ")) {
    const ends = range.split("-");
    set.add((0 + parseInt(ends[0], 16)) as u32, (0 + parseInt(ends[ends.length - 1], 16)) as u32);
  }
  return set;
}

const having = (name: string): CharSet => propertySet(findProperty(null, name));

const enum Is {
  Known = 1,
  Invalid = 2,
  Changing = 4,
  Combining = 8,
  Bidi = 16,
}

class Sets {
  private readonly learned = new CodeMap();
  readonly invalid = having("C").union(having("Z")).union(setOf("2ff0-2fff 31ef fffc-fffd")).without(setOf("0-7f 200c-200d"));
  readonly unmappable = having("Bidi_Control").union(having("Cn")).union(setOf("fffc-fffd e0001-e007f"));
  readonly changing = having("Changes_When_NFKC_Casefolded").without(setOf("df 3c2 200c-200d")).union(setOf("3002"));
  readonly ignored = having("Default_Ignorable_Code_Point");
  readonly folding = having("Changes_When_Casefolded");
  readonly cherokee = propertySet(findProperty("Script", "Cherokee"));
  readonly combining = having("M");
  readonly transparent = having("Mn").union(having("Me"));
  readonly joinsNext = setOf(JOINS_NEXT);
  readonly joinsLast = setOf(JOINS_LAST);
  readonly mark = this.transparent.union(setOf("1171e")).without(setOf("cbf cc6 11a07-11a08 11c3f"));
  readonly neutral = setOf(NEUTRAL);
  readonly leftward = setOf(LEFTWARD).without(this.mark).without(this.neutral);
  readonly arabicDigit = setOf(ARABIC_DIGIT);
  readonly digit = setOf(DIGIT);
  readonly bidi = this.leftward.union(this.arabicDigit);
  readonly inBidi = this.bidi.union(this.mark).union(this.digit).union(this.neutral);
  readonly neverFirst = this.mark.union(this.digit).union(this.neutral);

  private learn(c: u32): i32 {
    "use noinline";
    const ofText = (this.invalid.has(c) ? Is.Invalid : 0) | (this.changing.has(c) ? Is.Changing : 0);
    const all = Is.Known | ofText | (this.combining.has(c) ? Is.Combining : 0) | (this.bidi.has(c) ? Is.Bidi : 0);
    this.learned.set(Math.min(c, 0x10ffff), all);
    return all;
  }

  private is(c: u32, what: Is): boolean {
    return ((this.learned.get(Math.min(c, 0x10ffff)) || this.learn(c)) & what) !== 0;
  }

  private mappingOf(c: string): string {
    if (c === "ẞ") return "ß";
    if ("。．｡".includes(c)) return ".";
    if (this.unmappable.has(c.codePointAt(0)!)) return "\ufffd";
    let folded = "";
    for (const part of normalize(c, "NFKD")) {
      const n = part.codePointAt(0)!;
      if (this.ignored.has(n)) continue;
      folded += !this.folding.has(n) ? part : this.cherokee.has(n) ? toUpperCase(part) : toLowerCase(toUpperCase(part));
    }
    const mapped = normalize(folded, "NFKC");
    return mapped.includes(".") || mapped.includes("。") ? "\ufffd" : mapped;
  }

  mapped(domain: string): string | null {
    let all = "";
    let done = 0;
    for (let i = 0; i < domain.length && all.length <= MOST; i++) {
      const start = i;
      const c = domain.codePointAt(i)!;
      if (c > 0xffff) i++;
      if (!this.is(c, Is.Changing)) continue;
      all += domain.slice(done, start) + this.mappingOf(domain.slice(start, i + 1));
      done = i + 1;
    }
    return all.length + domain.length - done > MOST ? null : normalize(all + domain.slice(done), "NFC");
  }

  /** RFC 5892, appendix A */
  private isJoinerInPlace(label: u32[], at: int): boolean {
    if (at > 0 && isVirama(label[at - 1])) return true;
    let before = at - 1;
    let after = at + 1;
    while (before >= 0 && this.transparent.has(label[before])) before--;
    while (after < label.length && this.transparent.has(label[after])) after++;
    if (label[at] === JOINER || before < 0 || after === label.length) return false;
    return this.joinsNext.has(label[before]) && this.joinsLast.has(label[after]);
  }

  isValid(label: u32[]): boolean {
    if (label.length > 0 && this.is(label[0], Is.Combining)) return false;
    return label.every((c, i) => !this.is(c, Is.Invalid) && ((c !== JOINER && c !== NON_JOINER) || this.isJoinerInPlace(label, i)));
  }

  isBidi(label: u32[]): boolean {
    return label.some(c => this.is(c, Is.Bidi));
  }

  /** RFC 5893, section 2 */
  keepsDirection(label: u32[]): boolean {
    if (label.length === 0) return true;
    let last = label.length - 1;
    while (last > 0 && this.mark.has(label[last])) last--;
    if (this.neutral.has(label[last])) return false;
    if (!this.isBidi(label)) return !this.neverFirst.has(label[0]);
    if (label.some(c => this.digit.has(c)) && label.some(c => this.arabicDigit.has(c))) return false;
    return this.leftward.has(label[0]) && label.every(c => this.inBidi.has(c));
  }

  decoded(label: string): u32[] | null {
    if (!label.startsWith(PREFIX)) return pointsOf(label);
    const text = fromPunycode(label.slice(PREFIX.length));
    if (text === null || isPlainAscii(text) || text.startsWith(PREFIX) || normalize(text, "NFC") !== text) return null;
    const points = pointsOf(text);
    return points.some(c => this.is(c, Is.Changing)) ? null : points;
  }
}

let made: PerThread<Sets | null> = null;

function pointsOf(text: string): u32[] {
  const points: u32[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.codePointAt(i)!;
    points.push(c);
    if (c > 0xffff) i++;
  }
  return points;
}

/** For names whose direction has to be checked */
export const room = { units: 1073741823 as int };

/** Null if it is invalid */
export function domainToAscii(domain: string): string | null {
  const lowered = isPlainAscii(domain) ? asciiLower(domain) : null;
  if (lowered !== null && !lowered.includes(PREFIX)) return lowered;
  const sets = (made ??= new Sets());
  const mapped = sets.mapped(domain);
  if (mapped === null) return null;
  const labels: u32[][] = [];
  const encoded: string[] = [];
  for (const label of mapped.split(".")) {
    const points = sets.decoded(label);
    if (points === null) return null;
    const ascii = isPlainAscii(label) ? label : label.length > MOST_ENCODED ? null : PREFIX + toPunycode(points);
    if (ascii === null) return null;
    labels.push(points);
    encoded.push(ascii);
  }
  if (!labels.every(label => sets.isValid(label))) return null;
  if (!labels.some(label => sets.isBidi(label))) return encoded.join(".");
  return domain.length <= room.units && labels.every(label => sets.keepsDirection(label)) ? encoded.join(".") : null;
}

/** Of what `domainToAscii` gives */
export function domainToUnicode(domain: string): string {
  if (domain.length > MOST) return domain;
  return domain
    .split(".")
    .map(label => (label.startsWith(PREFIX) ? (fromPunycode(label.slice(PREFIX.length)) ?? label) : label))
    .join(".");
}
