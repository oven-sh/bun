"use dough";
import { BEYOND, CharSet, NO_CHARS, Reader } from "../index.ts";
import type { CodePoint } from "../index.ts";
import * as Emoji from "./emoji-data.ts";
import * as Data from "./property-data.ts";

const enum Kind {
  Category,
  Binary = 1000,
  Script = 2000,
  Extensions = 3000,
}

/** `names` has commas between the entries and spaces between the names of one. */
function entryOf(names: string, name: string): int {
  const isApart = (i: int): boolean => i < 0 || i === names.length || names.charCodeAt(i) <= 44;
  for (let at = names.indexOf(name); at >= 0 && name !== ""; at = names.indexOf(name, at + 1)) {
    if (!isApart(at - 1) || !isApart(at + name.length)) continue;
    let entry = 0;
    for (let i = 0; i < at; i++) if (names.charCodeAt(i) === 44) entry++;
    return entry;
  }
  return -1;
}

/** A number for `\p{name=value}`, or for `\p{value}` if there is no name, or -1. Both consist of letters, digits and underscores. */
export function findProperty(name: string | null, value: string): int {
  if (name === "Script" || name === "sc" || name === "Script_Extensions" || name === "scx") {
    const script = entryOf(Data.SCRIPT_NAMES, value);
    return script < 0 ? -1 : script + (name === "Script" || name === "sc" ? Kind.Script : Kind.Extensions);
  }
  if (name !== null && name !== "General_Category" && name !== "gc") return -1;
  const category = entryOf(Data.CATEGORY_NAMES, value);
  if (category >= 0 || name !== null) return category;
  const binary = entryOf(Data.BINARY_NAMES, value);
  return binary < 0 ? -1 : binary + Kind.Binary;
}

function flip(bounds: u32[], at: u32, isMember: boolean): void {
  if (isMember !== ((bounds.length & 1) !== 0)) bounds.push(at);
}

function ofCategories(mask: i32): CharSet {
  if (mask === 0) return NO_CHARS;
  const bounds: u32[] = [];
  const r = new Reader(Data.CATEGORIES, 0);
  for (let at = 0; r.more(); ) {
    const run = r.next();
    flip(bounds, at, ((mask >> run % 30) & 1) !== 0);
    at += Math.trunc(run / 30) + 1;
  }
  flip(bounds, BEYOND, false);
  return new CharSet(bounds);
}

/** `runs` has lengths, each followed by a number. */
function where(runs: string, test: (n: i32) => boolean): CharSet {
  const bounds: u32[] = [];
  const r = new Reader(runs, 0);
  for (let at = 0; r.more(); ) {
    const length = r.next();
    flip(bounds, at, test(r.next()));
    at += length;
  }
  flip(bounds, BEYOND, false);
  return new CharSet(bounds);
}

function distances(r: Reader): CharSet {
  const bounds: u32[] = [];
  for (let at = 0; r.more(); ) bounds.push((at += r.next()));
  return new CharSet(bounds);
}

function numbers(packed: string): i32[] {
  const all: i32[] = [];
  for (const r = new Reader(packed, 0); r.more(); ) all.push(r.next());
  return all;
}

function script(n: int): CharSet {
  const unknown = ofCategories(7 << 27);
  return n === entryOf(Data.SCRIPT_NAMES, "Unknown") ? unknown : where(Data.SCRIPTS, s => s === n).without(unknown);
}

function extensions(n: i32): CharSet {
  const isIn = Data.EXTENSION_LISTS.split(" ").map(list => numbers(list).includes(n));
  const listed = where(Data.EXTENSIONS, list => list !== 0);
  return propertySet(n + Kind.Script).without(listed).union(where(Data.EXTENSIONS, list => isIn[list]));
}

function binary(n: int): CharSet {
  const r = new Reader(Data.BINARY.split(" ")[n], 0);
  const other = r.next();
  const categories = r.next();
  return distances(r).toggling(other === 0 ? ofCategories(categories) : propertySet(other - 1 + Kind.Binary));
}

let known: PerThread<Gc<Map<int, CharSet>> | null> = null;

export function propertySet(property: int): CharSet {
  const sets = (known ??= new Map<int, CharSet>());
  let set = sets.get(property);
  if (set === undefined) {
    if (property >= Kind.Extensions) set = extensions(property - Kind.Extensions);
    else if (property >= Kind.Script) set = script(property - Kind.Script);
    else if (property >= Kind.Binary) set = binary(property - Kind.Binary);
    else set = ofCategories(numbers(Data.CATEGORY_MASKS)[property]);
    sets.set(property, set);
  }
  return set;
}

// ── properties of strings ──

const STRING_PROPERTIES =
  "Basic_Emoji,Emoji_Keycap_Sequence,RGI_Emoji_Modifier_Sequence,RGI_Emoji_Flag_Sequence," +
  "RGI_Emoji_Tag_Sequence,RGI_Emoji_ZWJ_Sequence,RGI_Emoji";
const ALL_EMOJI = 6;
const FIRST_TONE = 0x1f3fb;

export function findPropertyOfStrings(name: string): int {
  return entryOf(STRING_PROPERTIES, name);
}

export function singlesOfProperty(property: int): CharSet {
  return property === 0 || property === ALL_EMOJI ? distances(new Reader(Emoji.BASIC, 0)) : NO_CHARS;
}

function eachOf(packed: string, visit: (c: CodePoint) => void): void {
  const bounds = distances(new Reader(packed, 0)).bounds;
  for (let i = 0; i < bounds.length; i += 2) for (let c = bounds[i]; c < bounds[i + 1]; c++) visit(c);
}

function joined(out: string[]): void {
  const r = new Reader(Emoji.JOINED, 0);
  const last: i32[] = [0, 0, 0, 0];
  while (r.more()) {
    const shape = r.next();
    /** What is around the skin tones. */
    const pieces = [""];
    for (let i = 0; i < shape >> 1; i++) {
      const part = r.next();
      const distance = Math.trunc(part / 3);
      last[i] += (distance >> 1) ^ -(distance & 1);
      pieces[pieces.length - 1] += (i > 0 ? "‍" : "") + String.fromCodePoint(last[i]) + (part % 3 === 1 ? "️" : "");
      if (part % 3 === 2) pieces.push("");
    }
    if (pieces.length === 1) out.push(pieces[0]);
    for (let a = 0; a < 5 && pieces.length > 1; a++) {
      const start = pieces[0] + String.fromCodePoint(FIRST_TONE + a) + pieces[1];
      if (pieces.length === 2) out.push(start);
      for (let b = 0; b < 5 && pieces.length > 2; b++) {
        if (a !== b || (shape & 1) === 0) out.push(start + String.fromCodePoint(FIRST_TONE + b) + pieces[2]);
      }
    }
  }
}

/** The members that have more than one code point. */
export function stringsOfProperty(property: int): string[] {
  const out: string[] = [];
  const wants = (n: int): boolean => property === n || property === ALL_EMOJI;
  if (wants(0)) eachOf(Emoji.BASIC_WITH_SELECTOR, c => void out.push(String.fromCodePoint(c, 0xfe0f)));
  if (wants(1)) for (const key of "#*0123456789") out.push(key + "️⃣");
  if (wants(2)) {
    eachOf(Emoji.MODIFIED, c => {
      for (let tone = 0; tone < 5; tone++) out.push(String.fromCodePoint(c, FIRST_TONE + tone));
    });
  }
  let letters = 0;
  for (const r = new Reader(Emoji.FLAGS, 0); wants(3) && r.more(); ) {
    letters += r.next();
    out.push(String.fromCodePoint(0x1f1e6 + Math.trunc(letters / 26), 0x1f1e6 + (letters % 26)));
  }
  if (wants(4)) {
    for (const code of Emoji.SUBDIVISIONS.split(" ")) {
      let flag = "\u{1f3f4}";
      for (let i = 0; i < code.length; i++) flag += String.fromCodePoint(0xe0000 + code.charCodeAt(i));
      out.push(flag + "\u{e007f}");
    }
  }
  if (wants(5)) joined(out);
  return out;
}
