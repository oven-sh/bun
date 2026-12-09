import { At, BadPattern, compilePattern, Flag, FLAG_LETTERS, interpretNarrow, interpretWide, isInPair, matchUnits } from "./engine-regexp.ts";
import { parseFlags, PatternParser, registers, UNLIMITED, UNSET } from "./engine-regexp.ts";

class Pattern {
  readonly flags: u8;
  readonly groups: Int<1, 32767>;
  readonly names: string[];
  private narrow: Fixed<u32> | null = null;
  private wide: Fixed<u32> | null = null;
  private forAll: Pattern | null = null;

  constructor(
    readonly source: string,
    readonly flagText: string,
  ) {
    this.flags = parseFlags(flagText);
    const parser = new PatternParser(flat(source), this.flags, true);
    parser.parse();
    this.groups = parser.groups as Int<1, 32767>;
    this.names = parser.names.slice();
  }

  has(flags: u8): boolean {
    return (this.flags & flags) !== 0;
  }

  private compile(isWide: boolean): Fixed<u32> {
    "use cold";
    const parser = new PatternParser(flat(this.source), this.flags, false), tree = parser.parse(), isUnicode = this.has(Flag.Unicode | Flag.UnicodeSets);
    const entry = this.has(Flag.Sticky) ? At.Once : At.Search;
    return compilePattern(tree, isWide, isUnicode, this.groups, parser.hasBackrefs, entry, false, UNLIMITED);
  }

  /** Leaves in `registers` where the groups are, `offsetOf(s)` further on. */
  find(s: string, index: u32): boolean {
    if (!$mentions("%$$lastMatch")) return this.seek(s, index);
    if (!this.seek(s, index)) return false;
    last = new LastMatch(s, startOf(s), endOf(s), captured(this, s));
    return true;
  }

  private seek(s: string, index: u32): boolean {
    const units = unitsOf(s), begin = offsetOf(s), end = begin + s.length, from = begin + index;
    if (units instanceof Str8) return matchUnits(interpretNarrow, units, from, end, begin, (this.narrow ??= this.compile(false)));
    const isInside = this.has(Flag.Unicode | Flag.UnicodeSets) && isInPair(units, begin, end, from);
    return matchUnits(interpretWide, units, isInside ? from - 1 : from, end, begin, (this.wide ??= this.compile(true)));
  }

  /** Where to look after a match from `start` to `end` */
  after(s: string, start: u32, end: u32): u32 {
    if (end !== start) return end;
    return this.has(Flag.Unicode | Flag.UnicodeSets) && end < s.length && s.$$codePointAt(end) > 0xffff ? end + 2 : end + 1;
  }

  searching(): Pattern {
    return (this.forAll ??= this.has(Flag.Sticky) ? patternOf(this.source, this.flagText.replace("y", "")) : this);
  }
}

const patterns = new Map<string, Pattern>();

function patternOf(source: string, flags: string): Pattern {
  const key = flags + "/" + source, known = patterns.get(key);
  if (known !== undefined) return known;
  try {
    const made = new Pattern(source, flags);
    if (patterns.size >= 4096) patterns.clear();
    patterns.set(key, made);
    return made;
  } catch (e) {
    if (e instanceof BadPattern) throw new SyntaxError(e.message);
    throw e;
  }
}

const startOf = (s: string): u32 => (registers[0] - offsetOf(s)) >>> 0;
const endOf = (s: string): u32 => (registers[1] - offsetOf(s)) >>> 0;

function captured(p: Pattern, s: string): (string | undefined)[] {
  const all: (string | undefined)[] = [], begin = offsetOf(s);
  for (let i = 0; i < p.groups; i++) all.push(registers[2 * i] === UNSET ? undefined : s.slice(registers[2 * i] - begin, registers[2 * i + 1] - begin));
  return all;
}

class LastMatch {
  constructor(
    readonly text: string,
    readonly start: u32,
    readonly end: u32,
    readonly parts: (string | undefined)[],
  ) {}
}

let last: LastMatch | null = null;

/** `RegExp["$&"]`, `$1` to `$9`, `lastParen`, `leftContext`, `rightContext`, `input` */
export function $$lastMatch(part: int): string {
  if (last === null) return "";
  if (part <= 10) return (part < 10 ? last.parts.at(part) : last.parts.length > 1 ? last.parts.at(-1) : "") ?? "";
  return part === 11 ? last.text.slice(0, last.start) : part === 12 ? last.text.slice(last.end) : last.text;
}

type Groups = $Shared<$Record<string | undefined>>;

function named(p: Pattern, items: (string | undefined)[]): Groups | undefined {
  if (p.names.length === 0) return undefined;
  const all = new $Record<string | undefined>();
  all.$isBare = true;
  for (let i = 1; i < p.groups; i++) if (p.names[i] !== "" && (items[i] !== undefined || !all.$hasOwn(p.names[i]))) all.$set(p.names[i], items[i]);
  return all;
}

type Span = $Cell<number[]> | undefined;

class Indices {
  constructor(
    readonly $items: $Cell<Span[]>,
    readonly groups: $Shared<$Record<Span>> | undefined,
  ) {}

  $forJson(): $Cell<Span[]> {
    return this.$items;
  }
}

function spansIn(p: Pattern, s: string): Indices {
  const all: $Cell<Span[]> = [], begin = offsetOf(s), groups = new $Record<Span>();
  const spanOf = (i: int): Span => (registers[2 * i] === UNSET ? undefined : [registers[2 * i] - begin, registers[2 * i + 1] - begin]);
  for (let i = 0; i < p.groups; i++) all.push(spanOf(i));
  if (p.names.length === 0) return new Indices(all, undefined);
  groups.$isBare = true;
  for (let i = 1; i < p.groups; i++) if (p.names[i] !== "" && (all[i] !== undefined || !groups.$hasOwn(p.names[i]))) groups.$set(p.names[i], all[i] as Span);
  return new Indices(all, groups);
}

/** An array with more properties, unless it has all matches */
export class RegExpMatchArray {
  constructor(
    readonly $items: $Cell<(string | undefined)[]>,
    readonly index?: int,
    readonly input?: string,
    readonly groups?: Groups,
    readonly indices?: Indices,
  ) {}

  $forJson(): $Cell<(string | undefined)[]> {
    return this.$items;
  }

  toString(): string {
    return $joinedBy(this.$items, ",");
  }
}

export type RegExpExecArray = RegExpMatchArray;

export function $noMatches(): RegExpMatchArray {
  return new RegExpMatchArray([]);
}

/** Nothing can be done to the one any more, so that the other is all that counts. */
export function $textsOf<T>(m: RegExpMatchArray): T[] {
  return m.$items.map((item): T => item);
}

export function $matchOf(items: Each<string>): RegExpMatchArray {
  return new RegExpMatchArray(asKept([...items]));
}

function asKept(texts: Own<(string | undefined)[]>) {
  if ($isUntyped()) return opened(texts);
  return texts;
}

function opened(texts: (string | undefined)[]): unknown[] {
  const all: unknown[] = [];
  for (const text of texts) all.push(text);
  return all;
}

function matchIn(p: Pattern, s: string): RegExpMatchArray {
  const items = captured(p, s), groups = named(p, items);
  if ($mentions("indices")) return new RegExpMatchArray(asKept(items), startOf(s), s, groups, p.has(Flag.HasIndices) ? spansIn(p, s) : undefined);
  check(!p.has(Flag.HasIndices));
  return new RegExpMatchArray(asKept(items), startOf(s), s, groups);
}

function escaped(source: string): string {
  if (source === "") return "(?:)";
  let out = "", isInClass = false;
  for (let i = 0; i < source.length; i++) {
    const isEscaped = source[i] === "\\" && i + 1 < source.length, c = source[isEscaped ? ++i : i], end = "\n\r  ".indexOf(c);
    if (!isEscaped && (c === "[" || c === "]")) isInClass = c === "[";
    if (end >= 0) out += ["\\n", "\\r", "\\u2028", "\\u2029"][end];
    else out += isEscaped || (c === "/" && !isInClass) ? "\\" + c : c;
  }
  return out;
}

export class RegExp {
  lastIndex: number = 0;
  readonly $pattern: Pattern;
  private readonly $isShort = true;

  constructor(source, flags?: string) {
    if (source instanceof RegExp) this.$pattern = flags === undefined ? source.$pattern : patternOf(source.$pattern.source, flags);
    else this.$pattern = patternOf(source === undefined ? "" : $textOf(source), flags ?? "");
  }

  $cloned(): RegExp {
    return new RegExp(this);
  }

  static $call(source, flags?: string): RegExp {
    if (source instanceof RegExp && flags === undefined) return source;
    return new RegExp(source, flags);
  }

  static escape(s: string): string {
    let out = "";
    for (const c of s) {
      const code = c.$$codePointAt(0), isAlnum = code < 128 && ((code ^ 48) < 10 || ((code | 32) >= 97 && (code | 32) <= 122));
      if (isAlnum ? out === "" : ",-=<>#&!%:;@~'`\" ".includes(c)) out += "\\x" + code.toString(16);
      else if ("^$\\.*+?()[]{}|/".includes(c)) out += "\\" + c;
      else if ("\t\n\v\f\r".includes(c)) out += "\\" + "tnvfr"[code - 9];
      else if ($isSpace(code) || (code >= 0xd800 && code <= 0xdfff)) out += code < 256 ? "\\x" + code.toString(16) : "\\u" + code.toString(16);
      else out += c;
    }
    return out;
  }

  get source(): string {
    return escaped(this.$pattern.source);
  }

  get flags(): string {
    return [...FLAG_LETTERS].filter(c => this.$pattern.flagText.includes(c)).join("");
  }

  get global(): boolean {
    return this.$pattern.has(Flag.Global);
  }

  get ignoreCase(): boolean {
    return this.$pattern.has(Flag.IgnoreCase);
  }

  get multiline(): boolean {
    return this.$pattern.has(Flag.Multiline);
  }

  get dotAll(): boolean {
    return this.$pattern.has(Flag.DotAll);
  }

  get unicode(): boolean {
    return this.$pattern.has(Flag.Unicode);
  }

  get unicodeSets(): boolean {
    return this.$pattern.has(Flag.UnicodeSets);
  }

  get hasIndices(): boolean {
    return this.$pattern.has(Flag.HasIndices);
  }

  get sticky(): boolean {
    return this.$pattern.has(Flag.Sticky);
  }

  toString(): string {
    return "/" + this.source + "/" + this.flags;
  }

  $isBlankInJson(): void {}

  $show(p): void {
    p.addTinted("\x1b[0m\x1b[31m", this.toString());
  }

  $willMove(): void {
    if ($isUntyped() && $mentions("freeze") && $sideOf(this)?.$isFrozen === true) $isReadonly();
  }

  /** `s` is flat. */
  private seek(s: string): boolean {
    const p = this.$pattern;
    if (!p.has(Flag.Global | Flag.Sticky)) return p.find(s, 0);
    const from = this.lastIndex > 0 ? Math.trunc(this.lastIndex) : 0, isFound = from <= s.length && p.find(s, from >>> 0);
    this.$willMove();
    this.lastIndex = isFound ? endOf(s) : 0;
    return isFound;
  }

  test<T>(x: T): boolean {
    return this.seek(flat($textOf(x)));
  }

  exec<T>(x: T): RegExpMatchArray | null {
    const s = flat($textOf(x));
    return this.seek(s) ? matchIn(this.$pattern, s) : null;
  }

  $all(text: string): string[] | null {
    const s = flat(text), p = this.$pattern, all: string[] = [];
    this.$willMove();
    this.lastIndex = 0;
    for (let at: u32 = 0; at <= s.length && p.find(s, at); at = p.after(s, startOf(s), endOf(s))) all.push(s.slice(startOf(s), endOf(s)));
    return all.length === 0 ? null : all;
  }

  $replace(text: string, by): string {
    const s = flat(text), p = this.$pattern, out = new TextBuilder(), found: RegExpMatchArray[] = [];
    let done = 0, pieces = 0, widest = s;
    if (p.has(Flag.Global)) {
      this.$willMove();
      this.lastIndex = 0;
      for (let at: u32 = 0; at <= s.length && p.find(s, at); at = p.after(s, startOf(s), endOf(s))) found.push(matchIn(p, s));
    } else if (this.seek(s)) {
      found.push(matchIn(p, s));
    }
    for (const m of found) {
      const whole = m.$items[0] as string, at = m.index!, groups = m.groups;
      out.addPart(s, done, at);
      if (at > done) pieces++;
      if ($mentions("%$$lastMatch") && p.has(Flag.Global)) last = new LastMatch(s, at >>> 0, (at + whole.length) >>> 0, m.$items.slice());
      const put = typeof by === "function" ? $textOf($calledWith(by, whole, (i: int) => argument(m, i), m.$items.length + (groups === undefined ? 2 : 3))) : $substituted($textOf(by), whole, s, at, m.$items.slice(1), name => (groups === undefined ? null : (groups.$get(name) ?? "")));
      out.add(put);
      widest = $widerOf(widest, typeof by === "string" ? by : put);
      done = at + whole.length;
    }
    out.addPart(s, done, s.length);
    const all = out.finish();
    return typeof by === "string" && by === "" && all.length <= 12 && pieces + (done < s.length ? 1 : 0) < 2 ? all : $asWideAs(all, widest);
  }

  $split(text: string): (string | undefined)[] {
    const s = flat(text), p = this.$pattern.searching(), parts: (string | undefined)[] = [];
    if (s.length === 0) return p.find(s, 0) ? parts : [s];
    let done: u32 = 0;
    for (let at: u32 = 0; at < s.length && p.find(s, at); ) {
      const start = startOf(s), end = endOf(s);
      if (start >= s.length) break;
      if (end === done) {
        at = p.after(s, start, start);
        continue;
      }
      parts.push(s.slice(done, start));
      if (p.groups > 1) parts.push(...captured(p, s).slice(1));
      at = done = end;
    }
    parts.push(s.slice(done));
    return parts;
  }
}

function argument(m: RegExpMatchArray, i: int): string | int | undefined | Groups {
  const after = i - m.$items.length;
  return after < 0 ? m.$items[i] : after === 0 ? m.index : after === 1 ? m.input : after === 2 ? m.groups : undefined;
}

/** Made by a literal with the flag `g` */
export class $GlobalRegExp extends RegExp {}

export function $regexp(source: string, flags: string): RegExp {
  return new RegExp(source, flags);
}

export function $globalRegexp(source: string, flags: string): $GlobalRegExp {
  return new $GlobalRegExp(source, flags);
}

function* eachMatch(p: Pattern, s: string, from: u32): Generator<RegExpMatchArray> {
  for (let at = from; at <= s.length && p.find(s, at); ) {
    at = p.after(s, startOf(s), endOf(s));
    yield matchIn(p, s);
  }
}

function patternFor<T>(what: T): RegExp {
  return what instanceof RegExp ? what : new RegExp(what);
}

export abstract class String$regexp {
  match<T>(what: T) {
    if ($isPartOf<T, $GlobalRegExp>()) return what.$all(this);
    const re = patternFor(what);
    if (!re.global) return re.exec(this);
    const all = re.$all(this);
    return all === null ? null : $matchOf(all);
  }

  matchAll<T>(what: T): Generator<RegExpMatchArray> {
    const re = what instanceof RegExp ? what : new RegExp(what, "g");
    if (!re.global) throw new TypeError("String.prototype.matchAll argument must not be a non-global regular expression");
    return eachMatch(re.$pattern, flat(this), Math.min(Math.max(re.lastIndex, 0), 0xffffffff) >>> 0);
  }

  search<T>(what: T): int {
    const s = flat(this);
    return patternFor(what).$pattern.find(s, 0) ? startOf(s) : -1;
  }

  replace<T>(what: T, by): string {
    return what instanceof RegExp ? what.$replace(this, by) : $replacedText(this, $textOf(what), by, false);
  }

  replaceAll<T>(what: T, by): string {
    if (!(what instanceof RegExp)) return $replacedText(this, $textOf(what), by, true);
    if (!what.global) throw new TypeError("String.prototype.replaceAll argument must not be a non-global regular expression");
    return what.$replace(this, by);
  }

  $splitWithGaps$1<T>(what: T): (string | undefined)[] {
    if (what instanceof RegExp) return what.$split(this);
    return this.split$1(what).map((part): string | undefined => part);
  }

  $splitWithGaps$2<T, L>(what: T, limit: L): (string | undefined)[] {
    return this.$splitWithGaps$1(what).slice(0, (limit === undefined ? -1 : $plus(limit)) >>> 0);
  }

  split$1<T>(what: T): string[] {
    if (what instanceof RegExp) return what.$split(this).map(part => part!);
    if (what === undefined) return [this];
    return this.$$split(what);
  }
}

export function $textNotPattern(x: unknown, name): string {
  "use inline";
  if (typeof x === "string") return x;
  if (x instanceof RegExp) throw new TypeError("Argument to String.prototype." + name + " cannot be a RegExp");
  return $textOf(x);
}
