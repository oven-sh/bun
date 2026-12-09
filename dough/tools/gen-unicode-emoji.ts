// Writes the tables for the properties of strings. The host can only be asked about one string, so this tries what can be a member.
import { LAST, pack, points, signed, text, write } from "./unicode-pack.ts";

const ZWJ = "‍";
const VS = "️";
const tones = points("🏻🏼🏽🏾🏿").map(text);
const where = (re: RegExp) => Array.from({ length: LAST + 1 }, (_, c) => text(c)).filter(s => re.test(s));
const test = (name: string) => {
  const re = new RegExp(`^\\p{${name}}$`, "v");
  return (s: string) => re.test(s);
};

function bounds(members: string[]): string {
  const out: number[] = [];
  let at = 0;
  for (const c of members.map(s => s.codePointAt(0)!)) {
    if (out.length > 0 && c === at) out[out.length - 1]++;
    else out.push(c - at, 1);
    at = c + 1;
  }
  return pack(out);
}

const emoji = where(/^\p{Emoji}$/u);
const bases = where(/^\p{Emoji_Modifier_Base}$/u);
const isBasic = test("Basic_Emoji");
const isModified = test("RGI_Emoji_Modifier_Sequence");
const modified = emoji.filter(e => tones.some(t => isModified(e + t)));
if (!modified.every(e => tones.every(t => isModified(e + t)))) throw new Error("not with all tones");
if (String(emoji.filter(e => test("Emoji_Keycap_Sequence")(e + VS + "⃣"))) !== String([..."#*0123456789"])) throw new Error("other keycaps");

const flags: number[] = [];
for (let n = 0, at = 0; n < 26 * 26; n++) {
  if (!test("RGI_Emoji_Flag_Sequence")(text(0x1f1e6 + Math.floor(n / 26)) + text(0x1f1e6 + (n % 26)))) continue;
  flags.push(n - at);
  at = n;
}

/** The code of a region, then up to four letters or digits. */
function subdivisions(): string[] {
  const isTagged = test("RGI_Emoji_Tag_Sequence");
  const tags = (s: string) => [...s].map(c => text(0xe0000 + c.charCodeAt(0))).join("");
  const found: string[] = [];
  const extend = (code: string, more: number) => {
    for (const c of "abcdefghijklmnopqrstuvwxyz0123456789") {
      if (isTagged("🏴" + tags(code + c) + "\u{e007f}")) found.push(code + c);
      if (more > 1) extend(code + c, more - 1);
    }
  };
  let n = 0;
  for (const step of flags) extend(String.fromCharCode(97 + Math.floor((n += step) / 26), 97 + (n % 26)), 3);
  return found;
}

const isJoined = test("RGI_Emoji_ZWJ_Sequence");
const plain = emoji.flatMap(e => [e, e + VS]);
const firsts = [...plain, ...bases.map(e => e + tones[0])];
const lasts = [...plain, ...bases.map(e => e + tones[1])];
const found: string[][] = [];
const attempt = (...parts: string[]) => void (isJoined(parts.join(ZWJ)) && found.push(parts));
for (const a of firsts) for (const b of lasts) attempt(a, b);
const people = bases.filter(e => found.filter(parts => parts[0] === e).length > 9);
for (const a of people) for (const b of plain) for (const c of bases) for (const n of [0, 1]) attempt(n ? a + tones[0] : a, b, n ? c + tones[1] : c);
for (let i = 0; i < found.length; i++) {
  const parts = found[i];
  for (const e of lasts) attempt(...parts, e);
  if (parts.length > 2) for (const e of plain) attempt(...parts.slice(0, -1), e, parts.at(-1)!);
}

const PLAIN = 0;
const WITH_SELECTOR = 1;
const WITH_TONE = 2;
const joined: number[] = [];
let before: number[] = [];
let count = 0;
for (const sequence of [...new Set(found.map(parts => parts.join(ZWJ)))].sort()) {
  const parts = sequence.split(ZWJ);
  const toned = parts.filter(p => /.\p{EMod}$/u.test(p)).length;
  const withTones = (a: string, b: string) => sequence.replace(new RegExp(`${tones[0]}|${tones[1]}`, "gu"), t => (t === tones[0] ? a : b));
  const all = new Set(tones.flatMap(a => tones.map(b => withTones(a, b))).filter(isJoined));
  const onlyMixed = toned === 2 && all.size === 20 && !tones.some(t => all.has(withTones(t, t)));
  if (all.size !== 5 ** toned && !onlyMixed) throw new Error("some tones only: " + sequence);
  count += all.size;
  joined.push(parts.length * 2 + +onlyMixed);
  parts.forEach((p, i) => {
    const [c, next] = points(p);
    joined.push(signed(c - (before[i] ?? 0)) * 3 + (next === undefined ? PLAIN : next === 0xfe0f ? WITH_SELECTOR : WITH_TONE));
    before[i] = c;
  });
}
console.log(count, "sequences with joiners");

await write("emoji-data.ts", "gen-unicode-emoji.ts", {
  BASIC: bounds(where(/^\p{Basic_Emoji}$/v)),
  BASIC_WITH_SELECTOR: bounds(emoji.filter(e => isBasic(e + VS))),
  MODIFIED: bounds(modified),
  FLAGS: pack(flags),
  SUBDIVISIONS: subdivisions().join(" "),
  JOINED: pack(joined),
});
