"use dough";
import { fixed, flat, getenv, Narrow, narrowUnit, noteTexts, u64, Wide, wrapU64 } from "dough";
import { wyhash } from "../bun/hash/wyhash.ts";
import { At, BadPattern, compilePattern, Flag, interpretAtStart, interpretNarrow, staysAtStart, interpretWide, isInPair, JSObject, Loose, keyOfString } from "./index.ts";
import { breakPromise, matchUnits, narrowHere, NO_TABLE, ORIGINALS, Outline, spans, tableFor, UNSET, wideHere } from "./index.ts";
import { Outcome, parseFlags, PatternParser, Re, realm, Realm, registers, Shape, Term, throwRange, throwSyntax, watching } from "./index.ts";
import { UNLIMITED } from "./index.ts";
import type { JS, Key, Matcher, Units } from "./index.ts";

const MOST_CACHED = 4096;
const OFTEN = 4095;

/** The compiler replaces these three when it specializes the matcher for the patterns of a program. */
function nativeNarrow(i: int): Matcher<Narrow> | null {
  "use replaceable";
  return null;
}

function nativeWide(i: int): Matcher<Wide> | null {
  "use replaceable";
  return null;
}

function knownPatterns(width: int): string | null {
  "use replaceable";
  return null;
}

export function fingerprintOf(pattern: Pattern, code: Fixed<u32>): string {
  let one: u64 = u64(pattern.groups);
  let other: u64 = 0n;
  for (const word of code) {
    one = wrapU64((one ^ u64(word)) * 0x9e3779b97f4a7c15n);
    one ^= one >> 29n;
    other = wrapU64(other * 0x100000001b3n + one);
  }
  return one.toString(36) + other.toString(36);
}

/** Of all additions so far. */
const narrowCopies = new Map<string, Matcher<Narrow> | null>();
const wideCopies = new Map<string, Matcher<Wide> | null>();
let hasLooked = false;
const tells = getenv("DOUGH_HANDOVERS") !== undefined;

function lookForCopies(): void {
  "use standstill";
  hasLooked = true;
  knownPatterns(0)?.split(",").forEach((name, i) => void narrowCopies.set(name, nativeNarrow(i)));
  knownPatterns(1)?.split(",").forEach((name, i) => void wideCopies.set(name, nativeWide(i)));
}

export const enum Seen {
  Narrow = 1,
  Wide = 2,
  Needed = 4,
}

const LONGEST_WORD = 30;
export const NO_SIEVE = fixed<u32>(2 * (LONGEST_WORD + 2), 0xffffffff);
const holeFor = (first: u16, last: u16): Int<0, 63> => (first * 5 + last) & 63;

function sieveFor(pattern: Pattern): Fixed<u32> {
  const source = pattern.source;
  const from = source.startsWith("^(?:") ? 4 : source.startsWith("^(") ? 2 : 0;
  if (from === 0 || !source.endsWith(")$") || pattern.has(Flag.IgnoreCase | Flag.Multiline | Flag.Global | Flag.Sticky)) return NO_SIEVE;
  const sieve = fixed<u32>(NO_SIEVE.length, 0);
  for (const word of source.slice(from, -2).split("|")) {
    if (word.length === 0 || word.length > LONGEST_WORD) return NO_SIEVE;
    for (let i = 0; i < word.length; i++) if (!isOfWords(word.charCodeAt(i))) return NO_SIEVE;
    const hole = holeFor(word.charCodeAt(0), word.charCodeAt(word.length - 1));
    sieve[2 * word.length + (hole >> 5)] = (sieve[2 * word.length + (hole >> 5)] | (1 << (hole & 31))) >>> 0;
  }
  return sieve;
}

const isOfWords = (c: u16): boolean => (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122) || c === 95;

export function cannotMatch(pattern: Pattern, s: string): boolean {
  "use inline";
  if (s.length === 0) return false;
  const hole = holeFor(narrowUnit(s, 0), narrowUnit(s, s.length - 1));
  return ((pattern.sieve[2 * Math.min(s.length, LONGEST_WORD + 1) + (hole >> 5)] >>> (hole & 31)) & 1) === 0;
}

function whileGood(code: Fixed<u32> | null): Fixed<u32> | null {
  "use inline";
  return code !== null && code[At.Patience] !== 1 ? code : null;
}

export class Pattern implements Alone {
  /** With the whole match. */
  readonly groups: Int<1, 32767>;
  /** By number, if there are any. The empty string is for a group without a name. */
  readonly names: Key[];
  /** For where the groups of a match are, or 0 if its array cannot wait for its elements. */
  readonly room: u8;
  /** Such an array has needed them. */
  isNeeded = false;
  /** A plait has read them all. A copy may do that without the array. */
  isReadThrough = false;
  /** A copy has what the profile says instead. */
  readonly seen: u8 = Seen.Narrow | Seen.Wide | Seen.Needed;
  /** The next one in the cache that has the same source. */
  sibling: Pattern | null = null;
  /** The shape of the object for the named groups, and by number the slot in it. */
  groupsShape: Shape | null = null;
  slots: u32[] = [];
  private forAll: Pattern | null = null;
  /** If it can only match where it begins to look: the narrow units that can be there. */
  least: u8 = 0;
  spread: u8 = 255;
  /** If it matches nothing but whole words of a list: by length, a bit for each pair of first and last unit. */
  /** For all that a literal makes and nobody gets to see. */
  standIn: JSObject | null = null;
  sieve: Fixed<u32> = NO_SIEVE;
  table: Fixed<u8> = NO_TABLE;
  private hasTriedTable = false;
  private asked: u16 = 0;
  private outlined: Outline | null = null;
  /** Where the operands for `noteTexts` are. */
  text: u32 = 0;
  private readonly hasBackrefs: boolean;
  private tree: Term | null;
  private narrow: Fixed<u32> | null = null;
  private wide: Fixed<u32> | null = null;
  /** The fingerprints of the code before it has run, which changes it. */
  private ofNarrow = "";
  private ofWide = "";
  private runNarrow: Matcher<Narrow> = interpretNarrow;
  private runWide: Matcher<Wide> = interpretWide;

  constructor(
    readonly source: string,
    readonly flagText: string,
    readonly flags: u8,
    onlyChecks: boolean,
    /** If it is known to be good, and to have neither names nor back references: how many groups it has. */
    groups: u32 = 0,
  ) {
    const parser = new PatternParser(groups === 0 ? flat(source) : "", flags, onlyChecks);
    const tree = parser.parse();
    this.tree = onlyChecks ? null : tree;
    this.groups = (groups === 0 ? parser.groups : groups) as Int<1, 32767>;
    this.names = parser.names.map<Key>(keyOfString);
    this.room = this.names.length > 0 || this.has(Flag.HasIndices) || this.groups > 12 ? 0 : this.groups > 4 ? 24 : this.groups > 2 ? 8 : 4;
    this.hasBackrefs = parser.hasBackrefs;
  }

  groupsIfPlain(): u32 {
    return this.hasBackrefs || this.names.length > 0 ? 0 : this.groups;
  }

  has(flags: u8): boolean {
    return (this.flags & flags) !== 0;
  }

  isUnicode(): boolean {
    return this.has(Flag.Unicode | Flag.UnicodeSets);
  }

  /** `expected`: see `Writer`. */
  compile(isWide: boolean, expected: u32 = UNLIMITED): Fixed<u32> {
    "use cold";
    const tree = this.tree ?? new PatternParser(flat(this.source), this.flags, false).parse(), before = isWide ? this.wide : this.narrow;
    this.tree = null;
    const entry = this.has(Flag.Sticky) ? At.Once : At.Search, length = before === null ? expected : UNLIMITED;
    const code = compilePattern(tree, isWide, this.isUnicode(), this.groups, this.hasBackrefs, entry, this.has(Flag.Global), length);
    if (!hasLooked) lookForCopies();
    const fingerprint = watching.isOn || narrowCopies.size + wideCopies.size > 0 ? fingerprintOf(this, code) : "";
    code[At.Uses] = before?.[At.Uses] ?? 0;
    if (tells && !narrowCopies.has(fingerprint) && !wideCopies.has(fingerprint)) console.error("interpreted: " + nameOfPattern(this.source, this.flagText));
    if (isWide) {
      this.wide = code;
      this.ofWide = fingerprint;
    } else {
      this.narrow = code;
      this.text = code[At.Text];
      this.least = code[At.Range] & 255;
      this.spread = (code[At.Range] >>> 8) & 255;
      this.ofNarrow = fingerprint;
      this.sieve = sieveFor(this);
      if (this.spread < 255 && staysAtStart(code)) this.runNarrow = interpretAtStart;
    }
    this.findCopies();
    if (watching.isOn) used.add(this);
    return code;
  }

  outline(): Outline | null {
    if (this.source.length > 500) return null;
    if (this.outlined !== null) return this.outlined;
    const parsed = new PatternParser(flat(this.source), this.flags, false).parse();
    return (this.outlined = new Outline(parsed, this.flags, this.groups, this.source.length <= 128 && this.groups <= 8));
  }

  prepare(): void {
    if (this.narrow === null) this.compile(false);
  }

  /** It makes one if it can. */
  hasTable(): boolean {
    if (!this.hasTriedTable && !this.hasBackrefs && !this.has(Flag.Global | Flag.Sticky) && this.source.length < 200) {
      this.table = tableFor(new PatternParser(flat(this.source), this.flags, false).parse(), this.isUnicode());
    }
    this.hasTriedTable = true;
    return this.table !== NO_TABLE;
  }

  /** For a test that has not been told by the table */
  noteAsked(): void {
    "use inline";
    this.asked = (this.asked + 1) & OFTEN;
    if (this.asked === OFTEN && !this.hasTriedTable) this.hasTable();
  }

  findCopies(): void {
    if (this.ofNarrow !== "") this.runNarrow = narrowCopies.get(this.ofNarrow) ?? this.runNarrow;
    if (this.ofWide !== "") this.runWide = wideCopies.get(this.ofWide) ?? this.runWide;
  }

  /** Tells it from all others, in all programs. */
  mark(): number {
    return Number(wyhash(0n, new TextEncoder().encode(nameOfPattern(this.source, this.flagText))) >> 12n);
  }

  uses(): number {
    return (this.narrow?.[At.Uses] ?? 0) + (this.wide?.[At.Uses] ?? 0);
  }

  /** A text that is likely to match. */
  example(isSparing: boolean): string {
    return exampleOf(new PatternParser(flat(this.source), this.flags, false).parse(), isSparing, new Map<u32, string>());
  }

  /** A line of a profile. */
  usage(): string {
    return [this.narrow?.[At.Uses] ?? 0, this.wide?.[At.Uses] ?? 0, Number(this.isNeeded), nameOfPattern(this.source, this.flagText)].join(";");
  }

  /** The subject is what `units` has in `begin..end`. Leaves in `registers` where in `units` the groups are. */
  find<S extends Units>(units: S, from: u32, end: u32, begin: u32): boolean {
    "use inline";
    if (units instanceof Narrow) {
      const code = whileGood(this.narrow) ?? this.compile(false, (end - from) >>> 0);
      return matchUnits(this.runNarrow, units, from, end, begin, code);
    }
    const code = whileGood(this.wide) ?? this.compile(true, (end - from) >>> 0);
    return matchUnits(this.runWide, units, from, end, begin, code);
  }

  /** If it says that it needs room, `find` knows what to do. */
  tryToFind(units: Narrow, from: u32, end: u32, begin: u32): Outcome {
    "use inline";
    if (this.spread < 255 && (from >= end || (units.unit(from) - this.least) >>> 0 > this.spread)) return Outcome.Lost;
    const code = whileGood(this.narrow);
    return code === null ? Outcome.NeedsRoom : this.runNarrow(units, from, end, begin, code);
  }

  /** How much of `spans` all matches take, or `UNSET` if they have to be looked for in another way. */
  noteIfText(units: Narrow, begin: u32, end: u32): u32 {
    "use inline";
    const code = this.text === 0 ? null : this.narrow;
    return code === null ? UNSET : noteTexts(units, begin, end, code, this.text, spans);
  }

  tryToFindWide(units: Wide, from: u32, end: u32, begin: u32): Outcome {
    "use inline";
    const code = whileGood(this.wide);
    if (code === null) return Outcome.NeedsRoom;
    return this.runWide(units, from > begin && this.isUnicode() && isInPair(units, begin, end, from) ? from - 1 : from, end, begin, code);
  }

  /** Whatever the flags say. */
  findHere<S extends Units>(units: S, from: u32, end: u32, begin: u32): boolean {
    if (units instanceof Narrow) return matchUnits(narrowHere, units, from, end, begin, this.narrow ?? this.compile(false, 0));
    return matchUnits(wideHere, units, from, end, begin, this.wide ?? this.compile(true, 0));
  }

  /** One that looks for all matches, wherever they are. */
  searching(): Pattern {
    return (this.forAll ??= patternOf(this.source, [..."dgimsuv"].filter(flag => flag === "g" || this.flagText.includes(flag)).join("")));
  }

  /** Where to look after the match that is in `registers`. */
  next<S extends Units>(units: S, end: u32, begin: u32): u32 {
    "use inline";
    const after = registers[1];
    return after !== registers[0] ? after : this.isUnicode() && isInPair(units, begin, end, after + 1) ? after + 2 : after + 1;
  }
}

/** `isSparing`: it leaves out what it can, and takes the last of several ways. */
function exampleOf(t: Term, isSparing: boolean, groups: Map<u32, string>): string {
  if (t.kind === Re.Char) return String.fromCodePoint(t.n);
  if (t.kind === Re.Set) return String.fromCodePoint([97, 65, 49, 32].find(c => t.set.has(c)) ?? t.set.bounds.at(0) ?? 97);
  if (t.kind === Re.Alt) return exampleOf(isSparing ? t.kids[t.kids.length - 1] : (t.kids.find(kid => kid.shortest > 0) ?? t.kids[0]), isSparing, groups);
  if (t.kind === Re.Repeat) return exampleOf(t.kids[0], isSparing, groups).repeat(Math.min(Math.max(t.min, isSparing ? 0 : 1), t.max, 64));
  if (t.kind === Re.Backref) return groups.get(t.n) ?? "";
  let all = "";
  if (t.kind !== Re.Look || !(t.isNegative || t.isBehind)) for (const kid of t.kids) all += exampleOf(kid, isSparing, groups);
  if (t.kind === Re.Group) groups.set(t.n, all);
  return all;
}

const cache = new Map<string, Pattern>();
const used = new Set<Pattern>();
export const PATTERNS_USED = "regular expressions";

export function findCopiesOfPatterns(): void {
  lookForCopies();
  for (const p of used) p.findCopies();
}

export function patternsUsed(least: int): string[] {
  return [PATTERNS_USED, ...[...used].filter(p => p.uses() >= least).map(p => p.usage()), ""];
}

export function nameOfPattern(source: string, flags: string): string {
  let name = flags;
  for (let i = 0; i < source.length; i++) name += " " + source.charCodeAt(i);
  return name;
}

export function patternNamed(name: string): Pattern {
  const [flags, ...units] = name.split(" ");
  return patternOf(units.map(unit => String.fromCharCode(Number(unit) & 0xffff)).join(""), flags);
}

/** Throws a `BadPattern`. */
function cached(source: string, flags: string, onlyChecks: boolean, groups: u32 = 0): Pattern {
  const first = cache.get(source) ?? null;
  for (let p = first; p !== null; p = p.sibling) if (p.flagText === flags) return p;
  const made = new Pattern(source, flags, parseFlags(flags), onlyChecks, groups);
  if (cache.size >= MOST_CACHED) cache.clear();
  else made.sibling = first;
  cache.set(source, made);
  return made;
}

export function patternOf(source: string, flags: string): Pattern {
  try {
    return cached(source, flags, false);
  } catch (e) {
    if (e instanceof BadPattern) throwSyntax(e.message);
    if (e instanceof RangeError) throwRange("Out of memory: Invalid regular expression: too many nested disjunctions");
    throw e;
  }
}

/** `groups` is what `groupsIfPlain` has said. */
export function goodPattern(source: string, flags: string, groups: u32): Pattern {
  return groups === 0 ? patternOf(source, flags) : cached(source, flags, true, groups);
}

export class RegExpObject extends Loose {
  /** Compiled code counts on its pattern. */
  private isPromised = false;
  /** The first slot is `lastIndex`. */
  readonly inline: Tail<Fixed<JS>>;
  constructor(
    shape: Shape,
    room: u32,
    public pattern: Pattern,
    /** The realm whose constructor made it, unless it was for a subclass. */
    readonly home: Realm | null,
  ) {
    "use open";
    super(shape);
    this.inline = fixed<JS>(room, 0);
    this.slots = this.inline;
  }

  promised(): RegExpObject {
    this.isPromised = true;
    return this;
  }

  changeTo(pattern: Pattern): void {
    if (this.isPromised) breakPromise(ORIGINALS);
    this.pattern = pattern;
  }

  className(): string {
    return "RegExp";
  }
}

/** What is wrong with the literal, or null. */
export function checkRegExp(pattern: string, flags: string): string | null {
  try {
    cached(pattern, flags, true);
    return null;
  } catch (e) {
    if (e instanceof BadPattern) return e.message.startsWith("Invalid flags") ? "Invalid regular expression: invalid flags" : e.message;
    throw e;
  }
}

export function newRegExp(pattern: Pattern): JSObject {
  "use inline";
  return new RegExpObject(realm.regexp.shape, 1, pattern, realm);
}
