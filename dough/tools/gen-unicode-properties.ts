// Writes the tables for the property escapes of regular expressions, from what those of the host match.
import { LAST, pack, text, write } from "./unicode-pack.ts";

const CATEGORIES = `Lu Uppercase_Letter,Ll Lowercase_Letter,Lt Titlecase_Letter,Lm Modifier_Letter,Lo Other_Letter,Mn Nonspacing_Mark,Mc Spacing_Mark,
Me Enclosing_Mark,Nd Decimal_Number digit,Nl Letter_Number,No Other_Number,Pc Connector_Punctuation,Pd Dash_Punctuation,Ps Open_Punctuation,
Pe Close_Punctuation,Pi Initial_Punctuation,Pf Final_Punctuation,Po Other_Punctuation,Sm Math_Symbol,Sc Currency_Symbol,Sk Modifier_Symbol,
So Other_Symbol,Zs Space_Separator,Zl Line_Separator,Zp Paragraph_Separator,Cc Control cntrl,Cf Format,Cs Surrogate,Co Private_Use,Cn Unassigned`;
const GROUPS = `L Letter,LC Cased_Letter,M Mark Combining_Mark,N Number,P Punctuation punct,S Symbol,Z Separator,C Other`;
const BINARY = `ASCII,ASCII_Hex_Digit AHex,Alphabetic Alpha,Any,Assigned,Bidi_Control Bidi_C,Bidi_Mirrored Bidi_M,Case_Ignorable CI,Cased,
Changes_When_Casefolded CWCF,Changes_When_Casemapped CWCM,Changes_When_Lowercased CWL,Changes_When_NFKC_Casefolded CWKCF,
Changes_When_Titlecased CWT,Changes_When_Uppercased CWU,Dash,Default_Ignorable_Code_Point DI,Deprecated Dep,Diacritic Dia,Emoji,
Emoji_Component EComp,Emoji_Modifier EMod,Emoji_Modifier_Base EBase,Emoji_Presentation EPres,Extended_Pictographic ExtPict,Extender Ext,
Grapheme_Base Gr_Base,Grapheme_Extend Gr_Ext,Hex_Digit Hex,IDS_Binary_Operator IDSB,IDS_Trinary_Operator IDST,ID_Continue IDC,ID_Start IDS,
Ideographic Ideo,Join_Control Join_C,Logical_Order_Exception LOE,Lowercase Lower,Math,Noncharacter_Code_Point NChar,Pattern_Syntax Pat_Syn,
Pattern_White_Space Pat_WS,Quotation_Mark QMark,Radical,Regional_Indicator RI,Sentence_Terminal STerm,Soft_Dotted SD,
Terminal_Punctuation Term,Unified_Ideograph UIdeo,Uppercase Upper,Variation_Selector VS,White_Space space WSpace,XID_Continue XIDC,XID_Start XIDS`;
/** Those that do not follow from what `Intl` calls them. */
const SCRIPT_NAMES = `Anatolian_Hieroglyphs Bengali Beria_Erfe Canadian_Aboriginal Chorasmian Common Cuneiform Cypro_Minoan Dives_Akuru Duployan
Egyptian_Hieroglyphs Gunjala_Gondi Hanifi_Rohingya Han Inherited Khitan_Small_Script Khudawadi Lisu Malayalam Mandaic Manichaean Meetei_Mayek
Mende_Kikakui Meroitic_Hieroglyphs Miao Mro Nko Nushu Nyiakeng_Puachue_Hmong Ol_Onal Old_Turkic Oriya Phags_Pa Saurashtra Sharada SignWriting
Sora_Sompeng Tai_Tham Tai_Yo Tolong_Siki Tulu_Tigalari Unknown Warang_Citi Zanabazar_Square`.split(/\s/);

const names = (list: string) => list.split(/,\n?/).map(entry => entry.split(" "));

function isProperty(name: string): boolean {
  try {
    return !!new RegExp(`\\p{${name}}`, "u");
  } catch {
    return false;
  }
}

/** All code points in order, with the two kinds of surrogates kept apart. */
const stretches = [[0, 0xdc00], [0xdc00, LAST + 1]].map(([from, to]) => {
  let all = "";
  for (let c = from; c < to; c++) all += text(c);
  return all;
});

const known = new Map<string, Uint8Array>();
function members(name: string): Uint8Array {
  let set = known.get(name);
  if (set) return set;
  known.set(name, (set = new Uint8Array(LAST + 1)));
  for (const all of stretches) {
    for (const [run] of all.matchAll(new RegExp(`\\p{${name}}+`, "gu"))) {
      const last = run.codePointAt(run.length - (/[\u{10000}-\u{10ffff}]$/u.test(run) ? 2 : 1))!;
      set.fill(1, run.codePointAt(0)!, last + 1);
    }
  }
  return set;
}

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

function requireSame(aliases: string[], prefix = "") {
  for (const a of aliases) if (!same(members(prefix + a), members(prefix + aliases[0]))) throw new Error(a + " is not " + aliases[0]);
}

/** Where `value` changes, with what it becomes. -1 stands for any value. */
function runs(value: (c: number) => number): [number, number][] {
  const out: [number, number][] = [];
  for (let c = 0; c <= LAST; c++) {
    const v = value(c);
    if (out.length > 0 && (v === -1 || v === out.at(-1)![1])) out.at(-1)![0]++;
    else out.push([1, v]);
  }
  return out;
}

const categories = names(CATEGORIES);
const categoryOf = new Uint8Array(LAST + 1);
categories.forEach((aliases, i) => {
  requireSame(aliases);
  members(aliases[0]).forEach((is, c) => is && (categoryOf[c] = i));
});
const ofCategories = (mask: number) => categoryOf.map(i => (mask >> i) & 1);
const masks = categories.map((aliases, i) => 1 << i);
for (const aliases of names(GROUPS)) {
  requireSame(aliases);
  const mask = categories.reduce((m, c, i) => (members(aliases[0])[categoryOf.indexOf(i)] ? m | (1 << i) : m), 0);
  if (!same(ofCategories(mask), members(aliases[0]))) throw new Error(aliases[0]);
  masks.push(mask);
}

const letters = "abcdefghijklmnopqrstuvwxyz";
const scripts: string[][] = [];
const display = new Intl.DisplayNames("en", { type: "script" });
for (const a of letters) for (const b of letters) for (const c of letters) for (const d of letters) {
  const code = a.toUpperCase() + b + c + d;
  if (!isProperty("sc=" + code)) continue;
  const alike = scripts.find(s => same(members("sc=" + s[0]), members("sc=" + code)));
  if (alike) alike.push(code);
  else scripts.push([code]);
}
for (const s of scripts) {
  const candidates = [...s.map(code => display.of(code)!.replaceAll(" ", "_")), ...SCRIPT_NAMES];
  const found = candidates.filter(name => isProperty("sc=" + name) && same(members("sc=" + name), members("sc=" + s[0])));
  if (found.length === 0) throw new Error("no name for " + s + ", " + candidates[0]);
  for (const name of found) if (!s.includes(name)) s.push(name);
  requireSame(s, "scx=");
}
const hasNoScript = ofCategories(7 << 27);
const scriptOf = new Int16Array(LAST + 1).fill(-1);
const extensions: number[][] = Array.from(scriptOf, () => []);
scripts.forEach(([code], i) => {
  members("sc=" + code).forEach((is, c) => is && (scriptOf[c] = i));
  members("scx=" + code).forEach((is, c) => is && extensions[c].push(i));
});
const unknown = scripts.findIndex(s => s.includes("Zzzz"));
scriptOf.forEach((s, c) => {
  if ((s === unknown) !== !!hasNoScript[c]) throw new Error("the script of U+" + c.toString(16));
});
const lists = [""];
const extended = runs(c => {
  const list = String(extensions[c]);
  if (scriptOf[c] === unknown || list === String(scriptOf[c])) return 0;
  if (!lists.includes(list)) lists.push(list);
  return lists.indexOf(list);
});

/** The distances between the places where `a` and `b` begin or cease to differ. */
function difference(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  let at = 0;
  for (let c = 0, now = 0; c <= LAST + 1; c++) {
    const differs = c <= LAST ? a[c] ^ b[c] : 0;
    if (differs === now) continue;
    out.push(c - at);
    at = c;
    now = differs;
  }
  return out;
}

/** Each one is written as its difference from some categories, or from a property that is itself written that way. */
function binaryProperties(): string {
  const all = names(BINARY);
  const bases = all.map(aliases => {
    requireSame(aliases);
    const set = members(aliases[0]);
    const size = (mask: number) => pack(difference(set, ofCategories(mask))).length;
    let mask = 0;
    let least = size(0);
    for (let better = true; better; ) {
      better = false;
      for (let i = 0; i < categories.length; i++) {
        const now = size(mask ^ (1 << i));
        if (now < least) [mask, least, better] = [mask ^ (1 << i), now, true];
      }
    }
    return { mask, least, from: -1, isBase: false, set };
  });
  const savings = bases.flatMap((p, i) => bases.map((q, j) => ({ i, j, saved: p.least - pack(difference(p.set, q.set)).length })));
  for (const { i, j, saved } of savings.sort((a, b) => b.saved - a.saved)) {
    if (i === j || saved < 20 || bases[i].from >= 0 || bases[i].isBase || bases[j].from >= 0) continue;
    bases[i].from = j;
    bases[j].isBase = true;
  }
  return bases
    .map(p => pack(p.from < 0 ? [0, p.mask, ...difference(p.set, ofCategories(p.mask))] : [p.from + 1, 0, ...difference(p.set, bases[p.from].set)]))
    .join(" ");
}

await write("property-data.ts", "gen-unicode-properties.ts", {
  CATEGORY_NAMES: [...categories, ...names(GROUPS)].map(aliases => aliases.join(" ")).join(","),
  CATEGORY_MASKS: pack(masks),
  CATEGORIES: pack(runs(c => categoryOf[c]).map(([length, i]) => (length - 1) * 30 + i)),
  SCRIPT_NAMES: scripts.map(s => s.join(" ")).join(","),
  SCRIPTS: pack(runs(c => (hasNoScript[c] ? -1 : scriptOf[c])).flat()),
  EXTENSION_LISTS: lists.map(list => pack(list === "" ? [] : list.split(",").map(Number))).join(" "),
  EXTENSIONS: pack(extended.flat()),
  BINARY_NAMES: names(BINARY).map(aliases => aliases.join(" ")).join(","),
  BINARY: binaryProperties(),
});
