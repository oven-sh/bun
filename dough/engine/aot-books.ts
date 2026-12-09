"use dough";
// Writes what books.ts reads
import { atom, isInt32, sealed, unitsOf, Wide } from "dough";
import { F, K, Node } from "../compiler/ast.ts";
import { written } from "../compiler/outline.ts";
import * as E from "./index.ts";
import { Filled, Lettering, Spelled, Told } from "./index.ts";
import type { JS } from "./index.ts";

class Unfit extends Error {}

function signed(n: int): string {
  return written(((n << 1) ^ (n >> 31)) >>> 0);
}

function bits(...all: boolean[]): string {
  return written(all.reduce<int>((sum, is, i) => sum | (Number(is) << i), 0));
}

function counted(all: string[]): string {
  return written(all.length) + all.join("");
}

class Pile {
  readonly parts: string[] = [];
  size = 0;

  /** Where it is. */
  add(part: string): int {
    this.parts.push(part);
    this.size += part.length;
    return this.size - part.length;
  }
}

class Writer {
  private readonly strings = new Map<string, int>();
  private readonly scopes = new Map<E.ScopeInfo, int>();
  private readonly often = new Pile();

  /** By what stands for them at run time: those around the file. */
  private readonly outer = new Map<E.ScopeInfo, E.StaticScope>();

  constructor(
    private readonly entries: Gc<Map<E.Code, int>>,
    private readonly seldom: Pile,
    private readonly hasRun: (c: E.Code) => boolean,
  ) {}

  private entry(c: E.Code): string {
    return written((this.entries.get(c) ?? -1) + 1);
  }

  private readonly places = new Map<string, int>();

  /** See `Book.part`. */
  private placed(part: string, isRead: boolean): int {
    if (!this.places.has(part)) this.places.set(part, isRead ? 2 * this.often.add(part) : 2 * this.seldom.add(part) + 1);
    return this.places.get(part)!;
  }

  private put(part: string, isRead: boolean = true): string {
    return written(this.placed(part, isRead));
  }

  private string(s: string): string {
    if (!this.strings.has(s)) this.strings.set(s, this.strings.size);
    return written(this.strings.get(s)!);
  }

  private scope(info: E.ScopeInfo | null): string {
    if (info === null) return written(Told.None);
    const number = this.scopes.get(info), outer = this.outer.get(info);
    if (number === undefined && outer === undefined) throw new Unfit();
    return number !== undefined ? written(Told.First + number) : written(Told.ByDepth) + written(E.depthOf(outer!));
  }

  private variable(v: E.Variable): string {
    return this.scope(v.scope.info) + this.string(v.name) + written(v.index * 2 + (v.isElusive ? 1 : 0));
  }

  private value(v: JS | Empty, before: Map<JS | Empty, int>): string {
    if (v === undefined) return written(Spelled.Undefined);
    if (v === null) return written(Spelled.Null);
    if (typeof v === "boolean") return written(v ? Spelled.True : Spelled.False);
    if (typeof v === "number") return isInt32(v) ? written(Spelled.Int) + signed(v | 0) : written(Spelled.Number) + this.string(Object.is(v, -0) ? "-0" : String(v));
    if (typeof v === "string") return written(Spelled.Text) + this.string(v);
    if (v instanceof E.JSBigInt) return written(Spelled.BigInt) + this.string(E.bigToString(v, 10));
    if (before.has(v)) return written(Spelled.SameAs) + written(before.get(v)!);
    if (v instanceof E.TemplateSite) return written(Spelled.Template) + this.values(v.cooked.map<JS | Empty>(each => each)) + this.values(v.raw.map<JS | Empty>(each => each));
    if (v instanceof E.Pattern) return written(Spelled.Pattern) + this.string(v.source) + this.string(v.flagText) + written(v.groupsIfPlain());
    if (v instanceof E.ArrayLiteral && !v.isNeeded && v.elems.every(each => typeof each === "string")) return written(Spelled.Texts) + counted(v.elems.map(each => this.string(each as string)));
    if (v instanceof E.ArrayLiteral) return written(Spelled.Array) + bits(v.isNeeded) + this.values(v.elems);
    if (!(v instanceof E.ScopeInfo) || this.scopes.has(v)) throw new Unfit();
    this.scopes.set(v, this.scopes.size);
    const names = v.names.map((name, i) => this.string(name) + written(v.kinds[i] * 2 + (v.writes?.[i] === E.Assigned.Once ? 1 : 0)));
    return written(Spelled.Scope) + written(this.scopes.size - 1) + written(v.kind) + bits(v.isVarScope, v.isParameters, v.isWatched, v.isLasting, v.writes !== null, v.origin !== null, v.origin?.mayBeSingle === true, v.origin?.isSingle === true) + counted(names) + (v.origin === null ? "" : this.string(v.origin.place));
  }

  private values(all: (JS | Empty)[]): string {
    return counted(all.map(v => this.value(v, new Map<JS | Empty, int>())));
  }

  private announced(c: E.Code): string {
    const path = c.source.path;
    const isTwin = c.twinOf.length > 0;
    const flags = bits(c.isStrict, c.isSingle, c.isArrow, c.isConstructor, c.isPlain, c.isBase, c.isClass, c.isDerived, c.hasFields, c.mayBeMoved);
    const how = isTwin ? (c.needsElement ? Filled.ShortTwin : Filled.Twin) : c.role < 0 || c.role >= E.Role.Fields ? Filled.AtOnce : Filled.Later;
    const head = written(how) + this.string(c.name) + (isTwin ? written(Number(path.slice(path.lastIndexOf("#") + 1)) | 0) : "") + written(c.kind) + written(c.role + 1) + flags + written(c.start) + written(c.end - c.start) + written(c.arity);
    return head + this.scope(c.around) + this.entry(c) + this.body(c);
  }

  private body(c: E.Code): string {
    const made = E.asMade.get(c);
    if (made === undefined || c.pending !== null || c.functions.some(inner => inner.source !== c.source && !inner.source.isTwin)) throw new Unfit();
    const numbers = (all: int[]): string => counted(all.map(n => written(n)));
    const before = new Map<JS | Empty, int>();
    const constants = [...c.constants].map((v, i) => {
      const text = this.value(v, before);
      if (typeof v === "object" && !before.has(v)) before.set(v, i);
      return text;
    });
    const all = [bits(c.needsArguments, c.usesThis, c.notesArguments, c.neverYields, c.isResumable, c.runsOnce, c.isProgram, c.keySign > 0, c.keySign < 0)];
    all.push(written(c.registers), written(c.parameters), written(c.locals), numbers(c.handlers.map<int>(n => n)), numbers(c.argumentMap.map<int>(i => i + 1)), numbers(c.lastCalls.map<int>(n => n)));
    all.push(counted(made.map(unit => String.fromCharCode(unit & 255, unit >> 8))), counted(constants), counted([...c.caches].map(cache => this.string(cache.key instanceof E.JSSymbol ? "" : (E.keyToValue(cache.key) as string)) + written(cache.use))));
    all.push(counted(c.functions.map((inner, i) => (c.functions.indexOf(inner) < i ? written(Filled.SameAs) + written(c.functions.indexOf(inner)) : this.announced(inner)))), this.positions(c), this.tables(c));
    return this.put(all.join(""), this.hasRun(c));
  }

  private positions(c: E.Code): string {
    const p = c.positions;
    const all = [written(p.length)];
    for (let i = 0; i + 2 < p.length; i += 3) all.push(written(p[i] - (i === 0 ? 0 : p[i - 3])), signed(p[i + 1] - (i === 0 ? 0 : p[i - 2])), written(p[i + 2]));
    return this.put(all.join(""), false);
  }

  private tables(c: E.Code): string {
    const all = [counted(c.starts.map((pc, i) => written(pc - (i === 0 ? 0 : c.starts[i - 1])))), counted([...c.at.labels].map(n => written(n)))];
    all.push(counted([...c.at.calleeNames].map(([pc, name]) => written(pc) + this.string(name))));
    all.push(counted([...c.at.scopes].map(([pc, info]) => written(pc) + this.scope(info))));
    all.push(counted([...c.at.changes].map(([pc, v]) => written(pc) + this.variable(v))));
    all.push(counted([...c.at.uses].map(([pc, use]) => written(pc) + signed(use.hops) + (use.hops < 0 ? "" : this.variable(use.v)))));
    return this.put(all.join(""), this.hasRun(c));
  }

  private spell(): string {
    const ends: string[] = [], spellings: string[] = [];
    let end = 0;
    for (const s of this.strings.keys()) {
      const isPlain = !(unitsOf(s) instanceof Wide);
      const spelled = isPlain ? s : counted(s.split("").map(unit => written(unit.charCodeAt(0))));
      spellings.push(spelled);
      end += spelled.length;
      ends.push([18, 12, 6, 0].map(shift => String.fromCharCode(48 + ((end >> shift) & 63))).join("") + (!isPlain ? Lettering.Wide : typeof E.keyOfString(s) === "string" ? Lettering.Name : Lettering.Index));
    }
    if (end >= 1 << 24) throw new Unfit();
    return ends.join("") + spellings.join("");
  }

  private node(n: Node | null): string {
    if (n === null) return written(0);
    const nodes = (all: Node[]): string => counted(all.map(each => this.node(each)));
    return [n.kind + 1, n.pos, n.end, n.flags].map(k => written(k)).join("") + this.string(n.str) + this.string(n.raw) + this.node(n.a) + this.node(n.b) + nodes(n.list) + nodes(n.list2);
  }

  private module(f: E.FuncInfo, statements: Node[]): string {
    const left = new Node(K.Program, f.node.pos), declared = new Node(K.ExportNamed, 0);
    left.end = f.node.end;
    const note = (exported: string, name: string): void => {
      const spec = new Node(K.ExportSpec, 0);
      spec.raw = exported;
      spec.str = name;
      declared.list.push(spec);
    };
    for (const s of statements) {
      if (s.kind === K.Expr && s.a!.kind === K.Str && s.a!.str === "use dough") throw new Unfit();
      if (s.kind === K.Import || s.kind === K.ExportAll || s.kind === K.ExportNamed) left.list.push(s);
      else E.eachDeclaredExport(s, note);
    }
    left.list.push(declared);
    for (let s = f.outer; s !== null; s = s.parent) if (s.info !== null) this.outer.set(s.info, s);
    const all = [...f.scope.vars.values()];
    const local = new Set<string>(left.list.filter(s => s.kind === K.ExportNamed && !s.has(F.From)).flatMap(s => s.list.map(spec => spec.str)));
    const exported = all.filter(v => v.kind !== E.BindingKind.Import && local.has(v.name));
    if (exported.some(v => v.members !== null || v.scope.info === null)) throw new Unfit();
    const parts = [bits(f.origin.text.hasAwait, f.scope.allCaptured), this.node(left), this.value(f.scope.info, new Map<JS | Empty, int>())];
    parts.push(counted([...f.outer!.vars.values()].filter(v => v.used).map(v => this.string(v.name))));
    parts.push(counted(all.filter(v => v.kind === E.BindingKind.Import).map(v => this.string(v.name) + bits(v.used))));
    parts.push(counted(exported.map(v => this.variable(v))), this.entry(f.code), this.body(f.code));
    return parts.join("");
  }

  /** Where the head is. */
  book(program: E.Written): int {
    const f = program.f, isModule = f.role === E.Role.Module;
    if (f.origin.dependsOnOthers) throw new Unfit();
    const rest = this.put(isModule ? this.module(f, program.statements) : this.announced(f.code));
    const table = written(2 * this.often.add(this.spell()));
    return this.placed([isModule ? 1 : 0, this.strings.size, this.scopes.size].map(n => written(n)).join("") + table + rest, true);
  }

  text(): string {
    return this.often.parts.join("");
  }
}

const MOST_WIDE = 256;

function narrowed(s: string): string {
  return unitsOf(s) instanceof Wide ? s.split("\n").map(line => atom(line)).join("\n") : s;
}

/** Null if too much of it is wide. */
function shelve(text: string): string | null {
  const narrow: string[] = [], wide: string[] = [];
  let done = 0;
  for (let i = 0, last = 0; unitsOf(text) instanceof Wide && i < text.length; i++) {
    if (text.charCodeAt(i) < 256) continue;
    if (wide.push(written(i - last) + written(text.charCodeAt(i))) > MOST_WIDE + (text.length >> 12)) return null;
    narrow.push(narrowed(text.slice(done, i)), "?");
    last = i;
    done = i + 1;
  }
  return narrow.join("") + narrowed(text.slice(done)) + counted(wide) + linesOf(text);
}

function linesOf(text: string): string {
  const starts: u32[] = [], lines = [written(0)];
  E.findLines(text, starts);
  for (let i = 1; i < starts.length; i++) lines.push(written(starts[i] - starts[i - 1]));
  return counted(lines);
}

function compileAllOf(code: E.Code): void {
  const pending = code.pending;
  if (pending !== null) E.attempt(() => E.compile(code, pending), () => {});
  for (const inner of code.functions.slice()) compileAllOf(inner);
}

/** The index and the books. `byName` is what the directory of names has. */
export function writeBooks(byName: Map<string, int>, shelves: boolean, hasRun: (c: E.Code) => boolean): string[] {
  const entries: Gc<Map<E.Code, int>> = new Map<E.Code, int>(E.compiled.map(c => [c.code, byName.get(c.fingerprint) ?? -1]));
  const index: string[] = [], seldom = new Pile(), books = new Pile(), lines: ((first: int) => string)[] = [];
  for (const [key, program] of E.programs) {
    if (program.f.code.pending !== null) continue;
    compileAllOf(program.f.code);
    try {
      const writer = new Writer(entries, seldom, hasRun), source = program.f.origin.source, head = writer.book(program), at = books.add(writer.text());
      lines.push(first => [key, first + at, head, source.path].join(" "));
      if (program.f.origin.usesSought) index.push(E.SOUGHT + key + " ");
      const text = !shelves || program.mark === "" ? null : source.isCompiled ? linesOf(source.text) : shelve(source.text);
      if (text !== null) index.push([program.mark, seldom.add(text), source.length, E.digestOf(source)].join(" "));
    } catch (e) {
      if (!(e instanceof Unfit)) throw e;
    }
  }
  for (const [key, as] of E.printedKeys) index.push(E.PRINTED + key + " " + as);
  return [[...lines.map(line => line(seldom.size)), ...index].join("\n"), seldom.parts.join("") + books.parts.join("")];
}

/** For tests: scripts run as they come out of a book. */
export function readBackScripts(): void {
  E.writing.isOn = true;
  E.writing.readBack = f => {
    const program = new E.Written(f);
    compileAllOf(f.code);
    try {
      const seldom = new Pile(), writer = new Writer(new Map<E.Code, int>(), seldom, c => c.start % 2 === 0), head = writer.book(program);
      return new E.Book(sealed(seldom.parts.join("") + writer.text()), seldom.size, head, f.origin.source).script();
    } catch (e) {
      if (!(e instanceof Unfit)) throw e;
      return f.code;
    }
  };
}
