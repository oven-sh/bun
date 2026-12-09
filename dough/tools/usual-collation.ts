// Writes lib/usual/collation.txt: the order of strings in some languages, for programs without an engine. `bun tools/usual-collation.ts`
import { writeFileSync } from "node:fs";

const LOCALES = "en de fr es it pt nl sv fi nb no pl ro tr ru uk el bg he id ms ca et is hi gl eu af sw fil ga sl lb cs sk da hr lv lt ja zh ko de-u-co-phonebk es-u-co-trad".split(" ");
const RANGES = [
  [0x20, 0x7e], [0xa0, 0x2af], [0x2bc, 0x2bc], [0x2c6, 0x2c7], [0x2d8, 0x2dd], [0x300, 0x333], [0x335, 0x338], [0x342, 0x342], [0x345, 0x345], [0x370, 0x482], [0x48a, 0x556], [0x561, 0x587], [0x5d0, 0x5ea], [0x627, 0x64a],
  [0x10d0, 0x10f0], [0x1100, 0x1112], [0x1161, 0x1175], [0x11a8, 0x11c2], [0x1e00, 0x1ffe], [0x200b, 0x2027], [0x202f, 0x2044], [0x2060, 0x2060], [0x20a0, 0x20bf], [0x2103, 0x2103], [0x2116, 0x2116], [0x2122, 0x2122],
  [0x2190, 0x23ff], [0x2500, 0x27bf], [0x2b00, 0x2b59], [0x3000, 0x3003], [0x3008, 0x3011], [0x3041, 0x3096], [0x3099, 0x309a], [0x30a1, 0x30fb], [0x4e00, 0x9fff], [0xfb00, 0xfb04], [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff], [0xff01, 0xff5e], [0xfffd, 0xfffd], [0x1f1e6, 0x1f1ff], [0x1f300, 0x1faff],
];
/** Between the first and the last of a run */
const UP_TO = "";
/** The first of those that tell a letter from another as a mark does */
const UNWRITTEN = 0xe100;
/** The dot after an `l` */
const LAST_MARK = "\ue1ff";
/** The first of those that stand for two letters */
const PAIRS = 0xe200;
const USUAL = 2, UPPER = 8;
const LETTERS = [..."abcdefghijklmnopqrstuvwxyzžABCDEFGHIJKLMNOPQRSTUVWXYZŽ"];

const all = [..."\t\n\v\f\r"];
for (const [low, high] of RANGES) for (let c = low; c <= high; c++) if (!/\p{Cn}/u.test(String.fromCodePoint(c))) all.push(String.fromCodePoint(c));

class Order {
  ignored: string[] = [];
  marks: string[] = [];
  bases: string[] = [];
  /** What the others count as, their third weight and their case */
  others = new Map<string, [string, number, string]>();
  pairs: string[];
  punctuation = 0;

  constructor(locale: string) {
    const [first, second, third, cased] = (["base", "accent", "variant", "case"] as const).map(sensitivity => new Intl.Collator(locale, { sensitivity }).compare);
    this.pairs = LETTERS.flatMap(a => LETTERS.filter(b => third(a + b, a + "\u200b" + b) !== 0).map(b => a + b));
    const known = "ja zh ko".includes(locale) ? all.filter(c => !/\p{sc=Han}/u.test(c)) : all;
    const isNothing = (c: string, compare = third) => compare("x" + c + "y", "xy") === 0, rest = [...known, ...this.pairs].filter(c => !isNothing(c, first)).sort(third);
    const lower = (s: string) => s.toLocaleLowerCase(locale), isMixed = (c: string) => c !== lower(c) && c !== c.toLocaleUpperCase(locale);
    const caseOf = (c: string, spelt: string, isOne: boolean) => (cased(c, lower(spelt)) === 0 ? "l" : isOne ? (isMixed(c) ? "m" : "U") : cased(c, spelt.toLocaleUpperCase(locale)) === 0 ? "U" : "?");
    this.ignored = all.filter(c => isNothing(c));
    const written = all.filter(c => isNothing(c, first) && !isNothing(c) && c.normalize("NFD") === c).sort((a, b) => third("x" + a, "x" + b));
    const real = written.filter((c, i) => (i === 0 || second("x" + written[i - 1], "x" + c) !== 0) && (i + 1 === written.length || second("x" + c, "x" + written[i + 1]) !== 0));
    const classes: string[][] = [];
    for (const c of rest) {
      if (classes.length > 0 && first(classes.at(-1)![0], c) === 0) classes.at(-1)!.push(c);
      else classes.push([c]);
    }
    const several: string[][] = [], spelling = new Map<string[], string>();
    for (const each of classes) {
      if (this.bases.length > 0 && first(each[0], this.bases.at(-1) + "￿") < 0) several.push(each);
      else this.bases.push(each[0]), spelling.set(each, each[0]);
    }
    for (const each of several) {
      let spelt = "";
      for (let i = 0; i < 4 && first(spelt, each[0]) !== 0; i++) spelt += this.bases.findLast(base => first(spelt + base, each[0]) <= 0) ?? "";
      if (first(spelt, each[0]) === 0) spelling.set(each, spelt);
    }
    const isApart = (c: string) => second(c, [...c.normalize("NFD")].join("\u200b")) !== 0 && [...c.normalize("NFD")].length === 2;
    const later: string[] = [];
    for (const [each, spelt] of spelling) {
      const head = this.pairs.includes(spelt) && this.bases.includes(spelt) ? spelt : [...spelt][0], tail = spelt.slice(head.length), isOne = tail === "", whole = each.filter(c => c.normalize("NFD") === c || this.pairs.includes(c) || isApart(c) || first(c, [...c.normalize("NFD")][0]) !== 0);
      later.push(...each.filter(c => !whole.includes(c)));
      let unwritten = UNWRITTEN;
      for (let from = 0, to = 1; from < whole.length; from = to++) {
        while (to < whole.length && second(whole[from], whole[to]) === 0) to++;
        const alike = whole.slice(from, to), isPlain = second(alike[0], spelt) === 0, found = real.find(mark => second(alike[0], head + "\u200b" + mark + tail) === 0);
        const mark = isPlain ? "" : (found ?? (alike[0] === "ŀ" ? LAST_MARK : String.fromCharCode(unwritten++))), upper = alike.findIndex(c => c !== alike[0] && c === alike[0].toLocaleUpperCase(locale));
        const isAtEnd = !isOne && !isPlain && found === undefined && second(alike[0], head + "\u200b" + real[0] + tail) < 0;
        alike.forEach((c, i) => {
          let weight = i === 0 ? USUAL : upper < 0 ? USUAL + i : i < upper ? USUAL + i : i === upper ? UPPER : UPPER + 2 + i - upper;
          if (i > 0 && third(alike[i - 1], c) === 0) weight = this.others.get(alike[i - 1])?.[1] ?? USUAL;
          if (!isOne && isPlain) weight = third(c, head.toUpperCase() + tail) < 0 ? 4 : c.toLowerCase() !== c ? 10 : 20;
          if (mark === found && third(c, (i === upper ? head.toLocaleUpperCase(locale) : head) + "\u200b" + mark + tail) !== 0) return;
          if (c !== spelt) this.others.set(c, [isAtEnd ? spelt + mark : head + mark + tail, weight, caseOf(c, spelt, isOne)]);
        });
      }
    }
    this.marks = real;
    for (const c of later) {
      const parts = [...c.normalize("NFD")], longest = [3, 2, 1].find(n => n < parts.length + 1 && !later.includes(parts.slice(0, n).join("").normalize("NFC")) && [...parts.slice(0, n).join("").normalize("NFC")].length === 1)!;
      const start = parts.slice(0, longest).join("").normalize("NFC"), marks = parts.slice(longest), [spelt, weight, letterCase] = this.others.get(start) ?? [start, USUAL, caseOf(start, start, true)];
      const isTailored = second(c, start + "​" + marks.join("​")) !== 0;
      if (!isTailored && marks.every(mark => real.includes(mark)) && (this.others.has(start) || this.bases.includes(start))) this.others.set(c, [spelt + marks.join(""), weight, letterCase]);
      else if (!/\p{sc=Cyrl}|\p{sc=Grek}|[Ḁ-ỿƀ-ɏ]/u.test(c)) console.log(locale, "lacks", c);
    }
    const loose = new Intl.Collator(locale, { ignorePunctuation: true }).compare;
    this.punctuation = this.bases.findIndex(c => !isNothing(c, loose));
    for (const base of this.bases) if (base !== lower(base)) this.others.set(base, [base, USUAL, "U"]);
    const short = (s: string) => (this.pairs.includes(s) ? String.fromCharCode(PAIRS + this.pairs.indexOf(s)) : s), joined = this.bases.filter(base => this.pairs.includes(base));
    this.others = new Map([...this.others].map(([c, [spelt, ...more]]) => [short(c), [joined.reduce((s, pair) => s.replaceAll(pair, short(pair)), spelt), ...more]]));
    this.bases = this.bases.map(short);
    const accented = all.filter(c => /\p{sc=Latn}/u.test(c) && c.normalize("NFD") !== c), unknown = [...new Set(this.pairs.map(pair => pair[0]))].flatMap(a => accented.map(b => a + b));
    for (const pair of unknown.filter(pair => !this.pairs.includes(pair) && third(pair, pair[0] + "\u200b" + pair[1]) !== 0)) {
      const [base, ...marks] = pair[1].normalize("NFD"), plain = short(pair[0] + base), [spelt, weight, letterCase] = this.others.get(plain) ?? [plain, USUAL, "l"];
      this.pairs.push(pair);
      if (plain.length === 1 && marks.every(mark => real.includes(mark))) this.others.set(short(pair), [spelt + marks.join(""), weight, letterCase]);
    }
  }
}

function runs(chars: string[]): string {
  let out = "";
  for (let from = 0, to = 1; from < chars.length; from = to++) {
    while (to < chars.length && chars[to].codePointAt(0) === chars[to - 1].codePointAt(0)! + 1) to++;
    out += to - from > 3 ? chars[from] + UP_TO + chars[to - 1] : chars.slice(from, to).join("");
  }
  return out;
}

/** Those with the same weight, case and length are together. */
function groups(others: [string, [string, number, string]][]): string[] {
  const by = Map.groupBy(others, ([, [spelt, weight, letterCase]]) => weight.toString(36) + letterCase + spelt.length);
  return [...by].map(([key, each]) => key + each.map(([c, [spelt]]) => c + spelt).join(""));
}

const root = new Order("en"), at = new Map(root.bases.map((c, i) => [c, i])), lines = new Map<string, string[]>();
for (const locale of LOCALES) {
  const order = locale === "en" ? root : new Order(locale), pieces: (string | number[])[] = [];
  for (const c of order.bases) {
    const i = at.get(c), last = pieces.at(-1);
    if (i === undefined) pieces.push(c);
    else if (Array.isArray(last) && last[1] === i) last[1]++;
    else pieces.push([i, i + 1]);
  }
  const changed = [...order.others].filter(([c, it]) => root.others.get(c)?.join() !== it.join()), lost = [...root.others.keys()].filter(c => !order.others.has(c) && !order.bases.includes(c));
  if (order.ignored.join() !== root.ignored.join() || order.marks.join() !== root.marks.join() || order.punctuation !== root.punctuation) throw new Error(locale);
  const text = [pieces.map(p => (typeof p === "string" ? p : p.join("-"))).join(" "), lost.join(""), order.pairs.join(" "), ...groups(changed)].join("\t");
  lines.set(text, [...(lines.get(text) ?? []), locale]);
}
const text = [runs(root.ignored) + "\t" + root.marks.join(""), root.punctuation + " " + runs(root.bases.slice(5)), groups([...root.others]).join("\t"), ...[...lines].map(([line, names]) => ` ${names.join(" ")} \t${line}`)].join("\n") + "\n";
writeFileSync(`${process.argv[2] ?? import.meta.dir + "/../lib/usual"}/collation.txt`, text);
console.log(lines.size, Buffer.byteLength(text), text.split("\n").map(line => Buffer.byteLength(line)).join(" "));
