"use dough";
// The code of the files of a program, as an addition brings it along
import { atom, firstAddedText, fixed, Sealed, sealed, sealedAddedText, textPlus, texts3 } from "dough";
import { statSync } from "node:fs";
import { K, Node } from "../compiler/ast.ts";
import { digest, imaging, isLookedInto, isTiered, makeTwin, NO_UNIT, numberBirths, Origin, sourceOfTwin, Unread } from "./index.ts";
import { adoptNative, ArrayLiteral, BindingKind, Cache, Code, Embedded, embeddedText, FuncInfo, keyOfString, Kind, NO_CACHE, parseBigInt, goodPattern, Kept, Role } from "./index.ts";
import { ScopeInfo, ScopeKind, Source, StaticScope, TemplateSite, Use, Variable, watching } from "./index.ts";
import type { JS } from "./index.ts";

/** For each string: where it ends, and its `Lettering`. */
export const EACH_STRING = 5;

export const enum Lettering {
  Name,
  Index,
  /** It is spelled as numbers. */
  Wide,
}

export const enum Spelled {
  Undefined,
  Null,
  False,
  True,
  Int,
  Number,
  Text,
  BigInt,
  Scope,
  SameAs,
  Template,
  Pattern,
  Array,
  Texts,
}

export const enum Filled {
  Later,
  AtOnce,
  SameAs,
  Twin,
  ShortTwin,
}

/** How a scope is told: from 2 on by its number. */
export const enum Told {
  None,
  ByDepth,
  First,
}

export function depthOf(s: StaticScope): int {
  let depth = 0;
  for (let each = s.parent; each !== null; each = each.parent) depth++;
  return depth;
}

function signed(n: i32): i32 {
  return (n >>> 1) ^ -(n & 1);
}

/** As `written` spells them. */
class Numbers {
  constructor(
    private readonly units: Sealed,
    private at: u32,
  ) {}

  next(): i32 {
    "use inline";
    let c = this.units.unit(this.at++);
    if (c < 80) return c - 48;
    let n = 0;
    for (; c >= 80; c = this.units.unit(this.at++)) n = (n | (c - 80)) << 5;
    return n | (c - 48);
  }

  /** They have two units each. */
  fill(all: Fixed<u16>): void {
    for (let i = 0; i < all.length; i++) all[i] = this.units.half(this.at + 2 * i);
    this.at += 2 * all.length;
  }
}

/** All of a file. */
export class Book {
  private readonly strings: Fixed<string | null>;
  private readonly ends: int;
  private readonly spellings: int;
  private readonly infos: Fixed<ScopeInfo | null>;
  private readonly scopes = new Map<ScopeInfo, StaticScope>();
  readonly isModule: boolean;
  private readonly rest: Numbers;

  constructor(
    private readonly all: Sealed,
    private readonly first: int,
    head: int,
    readonly source: Source,
    /** Whose numbers it has. */
    readonly addition: int = firstAddedText(),
  ) {
    const n = this.part(head);
    this.isModule = n.next() !== 0;
    this.strings = fixed<string | null>(n.next(), null);
    this.infos = fixed<ScopeInfo | null>(n.next(), null);
    this.ends = first + (n.next() >> 1);
    this.spellings = this.ends + EACH_STRING * this.strings.length;
    this.rest = this.part(n.next());
  }

  /** What is seldom read comes ahead of all books, and has an odd number. */
  part(at: int): Numbers {
    return new Numbers(this.all, ((at & 1) === 0 ? this.first + at / 2 : (at - 1) / 2) >>> 0);
  }

  private endOf(i: int): u32 {
    const at = this.ends + EACH_STRING * i, all = this.all;
    return i < 0 ? 0 : ((all.unit(at) - 48) << 18) | ((all.unit(at + 1) - 48) << 12) | ((all.unit(at + 2) - 48) << 6) | (all.unit(at + 3) - 48);
  }

  string(i: int): string {
    return this.strings[i] ?? this.read(i);
  }

  private read(i: int): string {
    const from = (this.spellings + this.endOf(i - 1)) >>> 0, count = (this.endOf(i) - this.endOf(i - 1)) >>> 0;
    const how = (this.all.unit(this.ends + EACH_STRING * i + 4) - 48) as Lettering;
    if (how !== Lettering.Wide) return (this.strings[i] = how === Lettering.Name ? this.all.atom(from, count) : this.all.text(from, count));
    const n = new Numbers(this.all, from);
    const units: int[] = [];
    for (let left = n.next(); left > 0; left--) units.push(n.next());
    return (this.strings[i] = atom(String.fromCharCode(...units)));
  }

  noteScope(number: int, info: ScopeInfo): void {
    this.infos[number] = info;
  }

  scope(n: Numbers, outer: StaticScope | null): ScopeInfo | null {
    const told = n.next();
    if (told === Told.None) return null;
    if (told >= Told.First) return this.infos[told - Told.First];
    let s = outer!;
    for (let up = depthOf(s) - n.next(); up > 0; up--) s = s.parent!;
    this.scopes.set(s.info!, s);
    return s.info;
  }

  private static(info: ScopeInfo): StaticScope {
    const known = this.scopes.get(info);
    if (known !== undefined) return known;
    const s = new StaticScope(info.kind, null, null);
    s.adopt(info);
    this.scopes.set(info, s);
    return s;
  }

  variable(n: Numbers, outer: StaticScope | null): Variable {
    const s = this.static(this.scope(n, outer)!), name = this.string(n.next()), more = n.next();
    const known = s.vars.get(name);
    if (known !== undefined) return known;
    const v = s.declare(name, s.info!.kinds[more >> 1]);
    v.index = more >> 1;
    v.isElusive = (more & 1) !== 0;
    return v;
  }

  script(): Code {
    return announced(this, this.rest, null, null);
  }

  private node(n: Numbers): Node | null {
    const kind = n.next();
    if (kind === 0) return null;
    const made = new Node((kind - 1) as K, n.next());
    made.end = n.next();
    made.flags = n.next();
    made.str = this.string(n.next());
    made.raw = this.string(n.next());
    made.a = this.node(n);
    made.b = this.node(n);
    for (let left = n.next(); left > 0; left--) made.list.push(this.node(n)!);
    for (let left = n.next(); left > 0; left--) made.more().list2.push(this.node(n)!);
    return made;
  }

  /** It only has what it imports and exports. */
  module(syntax: u16, outer: StaticScope): FuncInfo {
    const n = this.rest;
    const origin = new Origin(this.source, syntax, "");
    const flags = n.next();
    origin.text.hasAwait = (flags & 1) !== 0;
    const f = new FuncInfo(this.node(n)!, Role.Module, origin, NO_UNIT, outer, "");
    origin.top = f;
    f.isStrict = f.scope.isVarScope = true;
    f.scope.allCaptured = (flags & 2) !== 0;
    f.scope.adopt(value(this, n, null) as ScopeInfo | null);
    if (f.scope.info !== null) this.scopes.set(f.scope.info, f.scope);
    for (let left = n.next(); left > 0; left--) outer.vars.get(this.string(n.next()))!.used = true;
    for (let left = n.next(); left > 0; left--) f.scope.declare(this.string(n.next()), BindingKind.Import).used = n.next() !== 0;
    for (let left = n.next(); left > 0; left--) this.variable(n, outer);
    f.code.pending = new Page(this, n.next() - 1, n.next(), outer);
    return f;
  }
}

function value(book: Book, n: Numbers, before: Fixed<JS> | null): JS {
  switch (n.next() as Spelled) {
    case Spelled.Undefined:
      return undefined;
    case Spelled.Null:
      return null;
    case Spelled.False:
      return false;
    case Spelled.True:
      return true;
    case Spelled.Int:
      return signed(n.next());
    case Spelled.Number:
      return Number(book.string(n.next()));
    case Spelled.Text:
      return book.string(n.next());
    case Spelled.BigInt:
      return parseBigInt(book.string(n.next()));
    case Spelled.SameAs:
      return before![n.next()];
    case Spelled.Template:
      return new TemplateSite(values(book, n), values(book, n));
    case Spelled.Pattern:
      return goodPattern(book.string(n.next()), book.string(n.next()), n.next() >>> 0);
    case Spelled.Array: {
      const isNeeded = n.next() !== 0, items = values(book, n).map<JS | Empty>(v => v);
      const literal = new ArrayLiteral(items, items.length);
      literal.isNeeded = isNeeded;
      return literal;
    }
    case Spelled.Texts: {
      const which = fixed<u32>(n.next(), 0);
      for (let i = 0; i < which.length; i++) which[i] = n.next() >>> 0;
      return new ArrayLiteral([], which.length, i => book.string(which[i]));
    }
    case Spelled.Scope: {
      const number = n.next(), info = new ScopeInfo(n.next() as ScopeKind), flags = n.next();
      info.isVarScope = (flags & 1) !== 0;
      info.isParameters = (flags & 2) !== 0;
      info.isWatched = (flags & 4) !== 0;
      info.isLasting = (flags & 8) !== 0;
      info.aboutOrigin = (flags >> 5) & 7;
      info.fill(n.next(), (flags & 16) !== 0, () => atom(book.string(n.next())), () => n.next());
      if (info.aboutOrigin !== 0) info.placeOfOrigin = book.string(n.next());
      book.noteScope(number, info);
      return info;
    }
  }
}

function values(book: Book, n: Numbers): JS[] {
  const all: JS[] = [];
  for (let left = n.next(); left > 0; left--) all.push(value(book, n, null));
  return all;
}

/** What it takes to make a closure. */
function announced(book: Book, n: Numbers, by: Code | null, outer: StaticScope | null): Code {
  const how = n.next() as Filled;
  if (how === Filled.SameAs) return by!.functions[n.next()];
  const name = book.string(n.next());
  const source = how >= Filled.Twin ? sourceOfTwin(name, how === Filled.ShortTwin, book.source, n.next()) : (by?.source ?? book.source);
  const code = new Code(name, n.next() as Kind, source);
  code.role = (n.next() - 1) as i8;
  const flags = n.next();
  code.start = n.next() >>> 0;
  code.end = (code.start + n.next()) >>> 0;
  code.arity = n.next() >>> 0;
  code.isStrict = (flags & 1) !== 0;
  code.isSingle = (flags & 2) !== 0;
  code.isArrow = (flags & 4) !== 0;
  code.isConstructor = (flags & 8) !== 0;
  code.isPlain = (flags & 16) !== 0;
  code.isBase = (flags & 32) !== 0;
  code.isClass = (flags & 64) !== 0;
  code.isDerived = (flags & 128) !== 0;
  code.hasFields = (flags & 256) !== 0;
  code.mayBeMoved = (flags & 512) !== 0;
  if (code.isPlain) code.call = code.entry;
  if (how >= Filled.Twin) makeTwin(code, how === Filled.ShortTwin);
  else if (by !== null) code.imports = by.imports;
  code.around = book.scope(n, outer);
  const page = new Page(book, n.next() - 1, n.next(), outer);
  code.pending = page;
  if (how === Filled.AtOnce) page.fill(code);
  return code;
}

export class Page extends Kept {
  /** Where the positions are. */
  private more = 0;
  private tables = 0;

  constructor(
    private readonly book: Book,
    /** In the tables of the addition. */
    readonly entry: int,
    private readonly at: int,
    /** What is around the file. */
    private readonly outer: StaticScope | null,
  ) {
    super();
  }

  isCurrent(): boolean {
    return this.book.addition === firstAddedText();
  }

  fill(code: Code): void {
    const { book, outer } = this;
    const n = book.part(this.at);
    const flags = n.next();
    code.needsArguments = (flags & 1) !== 0;
    code.usesThis = (flags & 2) !== 0;
    code.notesArguments = (flags & 4) !== 0;
    code.neverYields = (flags & 8) !== 0;
    code.isResumable = (flags & 16) !== 0;
    code.runsOnce = (flags & 32) !== 0;
    code.isProgram = (flags & 64) !== 0;
    code.keySign = (flags & 128) !== 0 ? 1 : (flags & 256) !== 0 ? -1 : 0;
    code.registers = n.next() >>> 0;
    code.parameters = n.next() >>> 0;
    code.locals = n.next() >>> 0;
    code.functions.length = code.handlers.length = code.argumentMap.length = code.lastCalls.length = 0;
    for (let left = n.next(); left > 0; left--) code.handlers.push(n.next() >>> 0);
    for (let left = n.next(); left > 0; left--) code.more().argumentMap.push(n.next() - 1);
    for (let left = n.next(); left > 0; left--) code.more().lastCalls.push(n.next() >>> 0);
    const ops = fixed<u16>(n.next(), 0);
    n.fill(ops);
    const constants = fixed<JS>(n.next(), undefined);
    for (let i = 0; i < constants.length; i++) constants[i] = value(book, n, constants);
    const caches = fixed<Cache>(n.next(), NO_CACHE);
    for (let i = 0; i < caches.length; i++) (caches[i] = new Cache(keyOfString(book.string(n.next())))).use = n.next() >>> 0;
    for (let left = n.next(); left > 0; left--) code.functions.push(announced(book, n, code, outer));
    code.ops = ops;
    code.constants = constants;
    code.constantCount = constants.length;
    code.getCaches(caches);
    this.more = n.next();
    this.tables = n.next();
    if (isTiered) code.untold = this;
    if (imaging.isOn || (watching.isOn && !isTiered)) this.fillInTables(code);
    code.unplaced = this;
    code.pending = null;
    adoptNative(code, code.role, this.isCurrent() ? this.entry : -2);
  }

  tell(code: Code): void {
    code.untold = null;
    this.fillInTables(code);
    numberBirths(code);
  }

  private fillInTables(code: Code): void {
    const { book, outer } = this, n = book.part(this.tables);
    code.starts.length = 0;
    for (let left = n.next(), pc = 0; left > 0; left--) code.starts.push((pc += n.next()) >>> 0);
    if (!watching.isOn || code.untold !== null) return;
    const at = code.at;
    for (let left = n.next(); left > 0; left--) at.labels.add(n.next());
    for (let left = n.next(); left > 0; left--) at.calleeNames.set(n.next(), book.string(n.next()));
    for (let left = n.next(); left > 0; left--) at.scopes.set(n.next(), book.scope(n, outer)!);
    for (let left = n.next(); left > 0; left--) at.changes.set(n.next(), book.variable(n, outer));
    for (let left = n.next(); left > 0; left--) {
      const pc = n.next(), hops = signed(n.next());
      const v = hops < 0 ? code.imports[-1 - hops].variable : book.variable(n, outer);
      if (v !== null) at.uses.set(pc, new Use(v, hops));
    }
  }

  place(code: Code): void {
    const n = this.book.part(this.more);
    const all = fixed<u32>(n.next(), 0);
    for (let i = 0; i + 2 < all.length; i += 3) {
      all[i] = ((i === 0 ? 0 : all[i - 3]) + n.next()) >>> 0;
      all[i + 1] = ((i === 0 ? 0 : all[i - 2]) + signed(n.next())) >>> 0;
      all[i + 2] = n.next() >>> 0;
    }
    code.positions = all;
    code.unplaced = null;
  }
}

const index = new Map<string, string>();
let indexed = -2;
let inProgram: Sealed[] | null = null;

export function hasBooks(): boolean {
  if (indexed !== firstAddedText()) {
    indexed = firstAddedText();
    index.clear();
    for (const line of embeddedText(Embedded.IndexOfBooks)?.split("\n") ?? []) if (line !== "") index.set(line.slice(0, line.indexOf(" ")), line);
  }
  return index.size > 0;
}

export function keysOfBooks(): string[] {
  return hasBooks() ? [...index.keys()] : [];
}

export function pathsOfBooks(): string[] {
  return keysOfBooks().filter(key => !key.startsWith("@")).map(key => index.get(key)!.split(" ").slice(3).join(" ")).filter(path => path.startsWith("/"));
}

function allBooks(): Sealed {
  return indexed >= 0 ? sealedAddedText(indexed + Embedded.Books) : (inProgram ??= [sealed(embeddedText(Embedded.Books)!)])[0];
}

export const SOUGHT = "!";

export function bookUsesSought(key: string): boolean {
  return index.has(SOUGHT + key);
}

export const PRINTED = "printed:";
/** For who writes books: the keys of the files in whose place something else is run, and `printedAs` of that */
export const printedKeys = new Map<string, int>();

export function printedBefore(key: string): int {
  return Number(index.get(PRINTED + key)?.split(" ")[1] ?? 0) | 0;
}

/** The key says all that the code depends on. */
export function bookFor(key: string, source: Source): Book | null {
  const line = index.get(key)?.split(" ");
  return line === undefined || isLookedInto(source) ? null : new Book(allBooks(), Number(line[1]) | 0, Number(line[2]) | 0, source);
}

const PLACE = 8;

export function forShelf(index: string, books: string): string {
  return books + index + String(books.length).padStart(PLACE, "0");
}

/** Those of the host: its own modules, with what copies need. */
export class Shelf {
  private readonly all: Sealed;
  private readonly index: string;

  /** What `forShelf` has made */
  constructor(text: string) {
    this.all = sealed(text);
    this.index = "\n" + text.slice(Number(text.slice(-PLACE)) | 0, -PLACE) + "\n";
  }

  bookFor(source: Source): Book | null {
    const at = this.index.indexOf("\n" + source.path + " ");
    const line = at < 0 ? null : this.index.slice(at + 1, this.index.indexOf("\n", at + 1)).split(" ");
    return line === null ? null : new Book(this.all, Number(line[1]) | 0, Number(line[2]) | 0, source, -2);
  }
}

/** The text of a file, and apart from it the wide units and the lengths of the lines. */
class Shelved extends Unread {
  constructor(
    private readonly all: Sealed,
    private readonly at: u32,
    length: int,
  ) {
    super(length);
  }

  slice(from: int, to: int): string {
    const start = Math.min(Math.max(from, 0), this.length), end = Math.min(Math.max(to, start), this.length);
    const wide = (this.wide ??= this.findWide());
    let text = "", done = start, low = 0;
    for (let high = wide.length >> 1; low < high; ) {
      const middle = (low + high) >> 1;
      if (wide[2 * middle] < start) low = middle + 1;
      else high = middle;
    }
    for (let i = 2 * low; i < wide.length && wide[i] < end; i += 2) {
      text = texts3(text, this.all.text((this.at + done) >>> 0, (wide[i] - done) >>> 0), String.fromCharCode(wide[i + 1] & 0xffff));
      done = wide[i] + 1;
    }
    return textPlus(text, this.all.text((this.at + done) >>> 0, (end - done) >>> 0));
  }

  /** The place of each, and the unit */
  private wide: Uint32Array | null = null;

  private findWide(): Uint32Array {
    const n = new Numbers(this.all, (this.at + this.length) >>> 0), wide = new Uint32Array(2 * Math.min(n.next(), this.length));
    for (let i = 0, at = 0; i < wide.length; i += 2) [wide[i], wide[i + 1]] = [(at += n.next()), n.next()];
    return wide;
  }

  findLines(starts: u32[]): void {
    const n = new Numbers(this.all, (this.at + this.length) >>> 0);
    for (let left = 2 * n.next(); left > 0; left--) n.next();
    for (let left = n.next(), at = 0; left > 0; left--) starts.push((at += n.next()) >>> 0);
  }
}

/** Who has a text in the place of the books */
export abstract class Keeper {
  abstract between(from: int, to: int): string;
}

/** Only the lengths of the lines */
class Lined extends Unread {
  constructor(
    private readonly all: Sealed,
    private readonly at: u32,
    length: int,
    private readonly keeper: Keeper,
  ) {
    super(length);
  }

  slice(from: int, to: int): string {
    const start = Math.min(Math.max(from, 0), this.length);
    return this.keeper.between(start, Math.min(Math.max(to, start), this.length));
  }

  findLines(starts: u32[]): void {
    const n = new Numbers(this.all, this.at);
    for (let left = n.next(), at = 0; left > 0; left--) starts.push((at += n.next()) >>> 0);
  }
}

/** It is another one once the file has been written to or replaced. "" if that could still go unnoticed. */
export function markOfFile(path: string): string {
  try {
    const s = statSync(path, { throwIfNoEntry: false });
    return s === undefined || Date.now() - s.ctimeMs < 2000 ? "" : "@" + digest([path, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join());
  } catch {
    return "";
  }
}

export function shelved(mark: string, path: string, base: string, keeper: Keeper | null = null): Source | null {
  const line = index.get(mark)?.split(" ");
  if (line === undefined) return null;
  const at = Number(line[1]) >>> 0, length = Number(line[2]) | 0;
  const source = new Source(path, keeper === null ? new Shelved(allBooks(), at, length) : new Lined(allBooks(), at, length, keeper), base);
  source.digest = line[3];
  return source;
}

export class Written {
  readonly statements: Node[];

  constructor(
    readonly f: FuncInfo,
    /** Of the file before it was read. */
    readonly mark: string = "",
  ) {
    this.statements = f.node.list.slice();
  }
}

/** For who writes books: by key, and what the code was like at first. */
export const programs = new Map<string, Written>();
export const asMade = new Map<Code, Gc<int[]>>();
export const writing: { isOn: boolean; readBack: (f: FuncInfo) => Code } = { isOn: false, readBack: f => f.code };

export function noteMade(code: Code): void {
  asMade.set(code, [...code.ops]);
}
