"use dough";
// What Bun's type checker has inferred, see "Types that are not written" in LANGUAGE.md. A hint is treated as if it had been written, so it is checked.
import { existsSync, readFileSync } from "node:fs";
import { F, K, Node, SyntaxErr, T } from "./ast.ts";
import { Found, Module, placeOfHint } from "./ir.ts";
import { IS_TOLD } from "./marks.ts";
import { parse, parseModule } from "./parser.ts";
import { Syntax, Text } from "./text.ts";
import { mentions } from "./dialect.ts";
import { Printed } from "./printed.ts";
import { TK } from "./types.ts";
import { assignedTo, callByName, callsItself, declarationOf, declareAhead, declareEarly, declareThis, declared, each, firstThis, gatherProperties, isBound, passesAll, nameIn, namesOfVar, ownThis, withProperties, withoutAccessors, withoutBind } from "./plainer.ts";

const COMPUTED = ["Partial", "Required", "Readonly", "Pick", "Omit", "Record", "Exclude", "Extract", "NonNullable", "Parameters", "ReturnType", "Awaited", "InstanceType", "ConstructorParameters"];

class Hint {
  /** Where its text is, after that of the module */
  at: int = -1;
  isWanted = false;
  isBanned = false;
  /** Nothing else tells the type. */
  isGivenUp = false;
  /** It has been asked for on the off chance, and is not used until it is asked for again. */
  isGuess = false;
  isPutAway = false;
  constructor(
    readonly kind: string,
    readonly start: int,
    readonly end: int,
    public text: string,
  ) {}
}

function anyAt(at: Node): Node {
  const n = new Node(K.TRef, at.pos);
  n.str = "any";
  return n;
}

function getsAnything(n: Node, list: string, isOpen: (e: Node) => boolean): boolean {
  const adds = n.kind === K.Call && n.a!.kind === K.Dot && (n.a!.str === "push" || n.a!.str === "unshift") ? n.a!.a : n.kind === K.Assign && n.a!.kind === K.Index ? n.a!.a : null;
  let isFound = adds?.kind === K.Ident && adds!.str === list && (n.kind === K.Call ? n.list.some(isOpen) : isOpen(n.b!));
  each(n, part => ((isFound ||= getsAnything(part, list, isOpen)), part));
  return isFound;
}

function unescaped(line: string): string {
  return line.split("\\\\").map(part => part.replaceAll("\\n", "\n").replaceAll("\\r", "\r")).join("\\");
}

function isOnlyType(text: string): boolean {
  try {
    const all = parseModule(text, true).list;
    return all.length === 1 && all[0].kind === K.TypeAlias && all[0].end === text.length && all[0].str.startsWith("$");
  } catch (e) {
    if (!(e instanceof SyntaxErr)) throw e;
    return false;
  }
}

/** `text` with what `change` makes of the outermost object types in it */
function withObjects(text: string, change: (object: string) => string): string {
  let made = "", from = 0, depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') for (i++; i < text.length && text[i] !== '"'; i++) i += text[i] === "\\" ? 1 : 0;
    else if (text[i] === "{" && depth++ === 0) (made += text.slice(from, i)), (from = i);
    else if (text[i] === "}" && --depth === 0) (made += change(text.slice(from, i + 1))), (from = i + 1);
  }
  return made + text.slice(from);
}

class Hinted {
  readonly all: Hint[] = [];
  readonly byKey = new Map<string, Hint>();
  /** It only grows, so that places stay. */
  readonly asked: Hint[] = [];
  /** Variables that the functions at these places keep before they have a value */
  readonly early: [int, string][] = [];
  tail = "";
  printed: string | null = null;
  isBegun = false;
  constructor(
    readonly length: int,
    readonly sum: number,
  ) {}

  private readonly wanted: Hint[] = [];

  /** The names under which object literals have generic functions */
  readonly generic = new Set<string>();

  /** Functions whose arguments choose the type of their result, and whether by overloads */
  private readonly choosers = new Map<string, boolean>();

  noteChoosers(n: Node): void {
    const f = n.kind === K.FuncDecl ? n.a : n.kind === K.Decl || n.kind === K.Member || n.kind === K.Prop ? n.b : null, name = n.kind === K.FuncDecl ? n.a!.str : (n.a?.str ?? "");
    if (f?.kind === K.Func && ((f!.has(F.Declare) && !n.has(F.Abstract)) || f!.targs.length > 0)) this.choosers.set(name, f!.has(F.Declare) || this.choosers.get(name) === true);
    each(n, part => (this.noteChoosers(part), part));
  }

  /** What TypeScript says of its result is what a cast has chosen. */
  isForced(n: Node): boolean {
    const isOverloaded = n.kind === K.Call ? this.choosers.get(n.a!.str) : undefined;
    return isOverloaded !== undefined && n.list.some(e => isToLiteral(e) || (isOverloaded === true && e.kind === K.As && (e.b?.str === "any" || e.b?.str === "never")));
  }

  /** A part of a type that needs itself is one type, however often it is spelled out. */
  nameWhatRecurs(): void {
    const names = new Map<string, string>(), aliases = this.all.filter(h => h.kind === "y"), nameOf = (h: Hint): string => h.text.slice(0, h.text.indexOf("="));
    for (const h of aliases) if (withObjects(h.text, () => "") === nameOf(h) + "=") names.set(h.text.slice(nameOf(h).length + 1), nameOf(h));
    const known = names.size, todo = aliases.map(h => h.text);
    while (todo.length > 0) {
      withObjects(todo.pop()!, object => {
        if (object.includes("$r") && !names.has(object)) names.set(object, "$s" + names.size);
        todo.push(object.slice(1, -1));
        return object;
      });
    }
    if (names.size === 0) return;
    const inside = (object: string): string => "{" + withObjects(object.slice(1, -1), short) + "}", short = (object: string): string => names.get(object) ?? inside(object);
    for (const h of this.all) h.text = withObjects(h.text, object => (h.kind === "y" && names.get(object) === nameOf(h) ? inside(object) : short(object)));
    for (const [object, name] of [...names].slice(known)) this.all.push(new Hint("y", 0, 0, name + "=" + inside(object)));
  }

  /** The call stays as it is. */
  askAside(n: Node): void {
    const h = this.byKey.get(keyOf("e", n.pos, n.end)), key = keyOf("E", n.pos, n.end);
    if (h !== undefined && !this.byKey.has(key)) this.byKey.set(key, new Hint("E", h.start, h.end, h.text));
    this.ask(this.byKey.get(key));
  }

  mayBeDirect(n: Node): boolean {
    if (n.kind !== K.Call || n.a!.kind !== K.Dot || !this.generic.has(n.a!.str)) return false;
    const of = n.a!.a!, text = this.byKey.get(keyOf(of.kind === K.Call ? "e" : "x", of.pos, of.end))?.text ?? "string";
    return text.startsWith("{") || !(text.endsWith("[]") || text.startsWith("[") || ["string", "any", "Map", "Set", "Promise", "Array", "ReadonlyArray", "ReadonlyMap", "ReadonlySet", "WeakMap"].includes(text.split("<")[0]));
  }

  ask(h: Hint | undefined): boolean {
    if (h?.isPutAway === true) return (h!.isPutAway = false), true;
    if (h === undefined || h.isWanted) return false;
    this.wanted.push(h);
    return (h.isWanted = true);
  }

  /** The constraint of a conditional type that needs itself leaves out what it has not got to. */
  distrustBounds(alias: Node): void {
    for (const h of [...this.byKey.values()]) if (h.kind === "t" && h.text.startsWith(alias.str + "<")) this.byKey.set(keyOf("T", h.start, h.end), new Hint("T", h.start, h.end, "any"));
    this.byKey.delete(keyOf("t", alias.a!.pos, alias.a!.end));
  }

  after(src: string): string {
    for (const h of this.wanted.splice(0)) {
      const head = h.kind === "y" ? "type " : "type $=";
      if (!isOnlyType(head + h.text)) continue;
      this.tail += "\n" + head;
      h.at = this.length + this.tail.length;
      this.tail += h.text;
      this.asked.push(h);
    }
    return src + this.tail;
  }

  /** For TypeScript `list[i] ?? null` has the type of `list[i]`, and `list[i]?.name` that of `list[i].name`. */
  private isBlind(n: Node): boolean {
    const isLink = n.has(F.Optional) && (n.kind === K.Dot || n.kind === K.Index || n.kind === K.Call), right = n.kind === K.Logical ? n.b! : null;
    const left = isLink || right !== null ? this.byKey.get(keyOf(isLink && n.a!.kind === K.Call ? "e" : "x", n.a!.pos, n.a!.end))?.text : undefined;
    if (left === undefined || ["null", "undefined", "any", "unknown"].some(word => left.includes(word))) return false;
    if (isLink || n.op === T.AndAnd) return n.a!.kind === K.Index || (isLink && (n.a!.kind === K.Ident || (n.a!.kind === K.Call && n.a!.a!.kind === K.Ident)));
    const made = right!.kind === K.Call || right!.kind === K.New ? (this.byKey.get(keyOf("e", right!.pos, right!.end))?.text ?? left) : left, head = (text: string): string => text.split("<")[0];
    if (n.op === T.Nullish && !made.includes("never") && !made.includes("any") && !left.includes(head(made))) return true;
    const isOther = right!.kind === K.Str || right!.kind === K.Template ? !left.includes("string") && !left.includes('"') : right!.kind === K.True || right!.kind === K.False ? !left.includes("boolean") : right!.kind === K.Num && left.includes("string");
    return (n.op === T.Nullish || !["string", "number", "boolean"].includes(left)) && (isOther || (isBlank(right) && right!.kind !== K.Array));
  }

  private names(type: Node, name: string): boolean {
    let isFound = type.str === name || this.byKey.get(keyOf("t", type.pos, type.end))?.text.includes(name + "<") === true;
    each(type, part => ((isFound ||= this.names(part, name)), part));
    return isFound;
  }

  /** For TypeScript `new Map()` is a `Map<any, any>`, though it becomes part of what is declared. */
  private isMeantBetter(n: Node, around: Node[]): boolean {
    if (n.kind !== K.New || n.list.length + n.targs.length > 0 || this.byKey.get(keyOf("e", n.pos, n.end))?.text.includes("<(any)") !== true) return false;
    let isReturned = false, inner = n;
    for (const outer of around.toReversed()) {
      if (isReturned && outer.kind !== K.Func) continue;
      const written = outer.kind === K.Func ? outer.b : outer.kind === K.Decl || outer.kind === K.Member ? outer.c : null;
      if (written !== null) return this.names(written, n.a!.str);
      isReturned = outer.kind === K.Return;
      if (!isReturned && !(outer.kind === K.Func && (inner.kind === K.Return || outer.has(F.ExprBody))) && !(outer.kind === K.Call && outer.a !== inner) && outer.kind !== K.Cond) return false;
      inner = outer;
    }
    return false;
  }

  /** What is told of `let x;` leaves out that it is given an `any`. */
  private banWhatIsOpen(n: Node, around: Node[]): void {
    const given = n.b!.kind === K.Await ? n.b!.a! : n.b!, text = this.byKey.get(keyOf(given.kind === K.Call ? "e" : "x", given.pos, given.end))?.text;
    if (text !== "any" && !(given !== n.b && text?.replaceAll("(any)", "any") === "Promise<any>")) return;
    for (const s of around.flatMap(outer => outer.list.slice())) {
      for (const d of s.kind === K.Var ? s.list.slice() : []) {
        if (d.c !== null || d.a!.str !== n.a!.str || !isBlank(d.b) || d.b?.kind === K.Array) continue;
        const h = this.byKey.get(keyOf("d", d.a!.pos, 0)) ?? new Hint("d", d.a!.pos, d.a!.end, "any");
        h.isBanned = h.isGivenUp = true;
        this.byKey.set(keyOf("d", d.a!.pos, 0), h);
      }
    }
  }

  /** What is told of it is the type of the object into which it is spread. */
  private banWhatIsSpread(n: Node): void {
    const h = n.kind === K.Object ? this.byKey.get(keyOf("c", n.pos, n.end)) : undefined;
    if (h !== undefined) h.isBanned = true;
    if (n.kind === K.Logical || n.kind === K.Cond) each(n, part => (this.banWhatIsSpread(part), part));
  }

  banWhatIsBlind(n: Node, around: Node[]): void {
    if (n.kind === K.Spread && around.at(-1)?.kind === K.Object) this.banWhatIsSpread(n.a!);
    if (n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Ident) this.banWhatIsOpen(n, around);
    let isReturned = false;
    for (const outer of this.isBlind(n) || this.isMeantBetter(n, around) || this.isForced(n) ? [n, ...around.toReversed()] : []) {
      if (outer.kind === K.Func && (outer.b !== null || !(isReturned || outer.has(F.ExprBody)))) break;
      if (isReturned && outer.kind !== K.Func) continue;
      isReturned = outer.kind === K.Return;
      const isCall = outer.kind === K.Call || outer.kind === K.New, isNamed = outer.kind === K.Decl || outer.kind === K.Member;
      for (const key of [keyOf("x", outer.pos, outer.end), isCall ? keyOf("e", outer.pos, outer.end) : "", isCall ? keyOf("a", outer.pos, outer.end) : "", outer.kind === K.Func ? keyOfResult(outer) : "", isNamed ? keyOf("d", outer.a!.pos, 0) : ""]) {
        const h = this.byKey.get(key);
        if (h !== undefined) h.isBanned = true;
      }
      if (isNamed || (outer.kind >= K.Program && !isReturned) || (outer.kind === K.Binary && outer !== n) || outer.kind === K.Template) break;
    }
    around.push(n);
    each(n, part => (this.banWhatIsBlind(part, around), part));
    around.pop();
  }

  within(n: Node, kind: string): Hint | undefined {
    return this.all.find(h => h.kind === kind && n.pos <= h.start && h.end <= n.end);
  }

  askAll(fits: (h: Hint) => boolean, isGuess: boolean = false): boolean {
    let isNew = false;
    for (const h of this.all) if (fits(h) && this.ask(h)) (isNew = true), (h.isGuess = isGuess);
    return isNew;
  }
}

function keyOf(kind: string, start: int, end: int): string {
  return kind === "t" || kind === "T" || kind === "x" ? kind + start + ":" + end : kind + (kind === "e" || kind === "a" || kind === "R" ? end : start);
}

/** Arrows can end together, and where a method begins is a matter of opinion. */
function keyOfResult(f: Node): string {
  return keyOf(f.has(F.Arrow) ? "r" : "R", f.pos, f.end);
}

function genericMembers(n: Node, program: Node, into: Set<string>): void {
  const isGeneric = (value: Node | null): boolean => value?.kind === K.Func && value!.targs.length > 0;
  const declares = (at: Node, name: string): boolean => {
    let does = (at.kind === K.FuncDecl && at.a!.str === name && isGeneric(at.a)) || (at.kind === K.Decl && at.a!.str === name && isGeneric(at.b));
    if (at.kind < K.TypeAlias) each(at, part => ((does ||= declares(part, name)), part));
    return does;
  };
  for (const p of n.kind === K.Object ? n.list.slice() : []) if (p.kind === K.Prop && !p.has(F.Computed) && (isGeneric(p.b) || (p.b?.kind === K.Ident && declares(program, p.b!.str)))) into.add(p.a!.str);
  each(n, part => (genericMembers(part, program, into), part));
}

function isToLiteral(n: Node): boolean {
  return n.kind === K.As && !n.has(IS_TOLD) && n.b?.kind === K.TLit && (n.b!.a!.kind === K.Str || n.b!.a!.kind === K.Num) && n.a!.kind !== n.b!.a!.kind;
}

function isBlank(value: Node | null): boolean {
  if (value === null || value.kind === K.Null || (value.kind === K.Ident && value.str === "undefined")) return true;
  return value.kind === K.Array && value.list.length === 0;
}

/** Outlasts the rounds of lowering. */
/** TypeScript takes `never[]` for any array. */
function toldCast(n: Node, type: Node): Node {
  const cast = new Node(K.As, n.pos);
  cast.end = n.end;
  cast.flags |= IS_TOLD;
  cast.a = n;
  cast.b = type;
  return cast;
}

/** It has a type of its own, whatever is expected. */
function isFound(n: Node): boolean {
  return n.kind === K.Call || n.kind === K.Ident || n.kind === K.Dot || n.kind === K.Index || ((n.kind === K.Await || n.kind === K.NonNull) && isFound(n.a!));
}

function isEmptyList(t: Node): boolean {
  return t.kind === K.TTuple ? t.list.some(isEmptyList) : t.kind === K.TArray && (isEmptyList(t.a!) || t.a!.str === "never");
}

export class Hints {
  private readonly files = new Map<string, Hinted>();
  private isWiser = false;
  private rounds = 0;

  constructor(private readonly path: string) {
    let file: Hinted | null = null;
    for (const line of existsSync(path) ? readFileSync(path, "utf8").split("\n") : []) {
      if (line === "") continue;
      const [kind, one, other] = line.split(" "), rest = line.slice(kind.length + one.length + other.length + 3);
      if (kind === "file") {
        file = new Hinted(Number(one) | 0, Number(other));
        this.files.set(rest.startsWith("/") ? rest : path.slice(0, path.lastIndexOf("/") + 1) + rest, file);
        continue;
      }
      if (kind === "p") {
        file!.printed = unescaped(rest);
        continue;
      }
      const h = new Hint(kind, Number(one) | 0, Number(other) | 0, rest);
      file!.all.push(h);
      file!.byKey.set(keyOf(kind, h.start, h.end), h);
      if (kind === "r") file!.byKey.set(keyOf("R", h.start, h.end), h);
    }
  }

  private readonly known = new Map<string, Printed | null>();
  private scripts: Map<string, string> | null = null;

  /** For a file of which TypeScript says nothing */
  private printedApart(path: string): string | null {
    if (this.scripts === null) {
      const all = new Map<string, string>(), from = this.path + ".texts";
      for (const line of existsSync(from) ? readFileSync(from, "utf8").split("\n") : []) all.set((line.startsWith("/") ? "" : from.slice(0, from.lastIndexOf("/") + 1)) + line.slice(0, Math.max(line.indexOf("\t"), 0)), line.slice(line.indexOf("\t") + 1));
      this.scripts = all;
    }
    return this.scripts!.has(path) ? unescaped(this.scripts!.get(path)!) : null;
  }

  printedFor(m: Module): Printed | null {
    const file = this.files.get(m.path), text = this.known.has(m.path) ? null : file === undefined ? this.printedApart(m.path) : file.printed;
    if (text === null || this.known.has(m.path)) return this.known.get(m.path) ?? null;
    this.known.set(m.path, null);
    try {
      this.known.set(m.path, new Printed(m.src.slice(0, file?.length ?? m.src.length), text, file === undefined, m.isWrapped));
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
    }
    return this.known.get(m.path) ?? null;
  }

  /** `src` with what has been asked for */
  textOf(path: string, src: string, isGuest: boolean): string {
    const file = this.files.get(path);
    if (file === undefined) return src;
    if (file.isBegun) return file.after(src);
    let sum = 0;
    for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) < 128) sum = (Math.imul(sum, 31) + src.charCodeAt(i)) >>> 0;
    if (src.length !== file.length || sum !== file.sum) return this.files.delete(path), src;
    file.isBegun = true;
    if (!isGuest) file.nameWhatRecurs();
    file.askAll(h => h.kind === "y" || h.kind === "a");
    if (this.asksPlain) this.askForPlainNames();
    const program = path.endsWith("x") ? parse(new Text(src, Syntax.Module | Syntax.TypeScript | Syntax.Jsx)) : parseModule(src, true), conditional = new Set<string>(program.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)).filter(s => s.kind === K.TypeAlias && (s.a!.kind === K.TCond || s.a!.kind === K.TMapped)).map(s => s.str));
    for (const s of program.list.map(top => (top.kind === K.ExportDecl ? top.a! : top))) if (s.kind === K.TypeAlias && s.a!.kind === K.TCond && mentions(s.a, [s.str])) file.distrustBounds(s);
    const methods = new Set<Node>();
    genericMembers(program, program, file.generic);
    if (!isGuest) file.noteChoosers(program);
    const visit = (n: Node): Node => {
      if (file.mayBeDirect(n)) file.askAside(n);
      if (n.kind === K.New && n.a!.str === "Map" && n.targs.length === 0 && n.list.at(0)?.kind === K.Array && n.list[0].list.at(0)?.kind === K.Array) file.ask(file.byKey.get(keyOf("e", n.pos, n.end)));
      const isComputed = (n.kind === K.TTypeof && !(n.str < "a")) || (n.kind === K.TInter && n.list[0].kind !== K.TKeyof) || n.kind === K.TOpaque || n.kind === K.TCond || (n.kind === K.TRef && (COMPUTED.includes(n.str) || conditional.has(n.str)));
      if (isComputed && file.ask(file.byKey.get(keyOf("t", n.pos, n.end)))) return n;
      if (n.kind === K.Func && n.b === null && n.has(F.Async | F.Star)) file.ask(file.byKey.get(keyOfResult(n)));
      if (n.kind === K.Interface && (n.list.length === 0 || n.list2.some(parent => COMPUTED.includes(parent.str))) && file.ask(file.within(n, "i"))) return n;
      if (n.kind === K.Member && n.has(F.Method | F.Getter | F.Setter | F.Ctor)) methods.add(n.b!);
      if (callsItself(n)) for (const p of n.list) file.ask(file.byKey.get(keyOf("d", p.a!.pos, 0)));
      if (!methods.has(n) && ownThis(n) !== null) file.ask(file.byKey.get(keyOf("x", ownThis(n)!.pos, ownThis(n)!.end)));
      if (n.kind === K.Block || n.kind === K.Program) for (const s of withProperties(n)) file.ask(file.byKey.get(keyOf("d", s.list[0].a!.pos, 0)));
      if (isBound(n, program) || (n.kind === K.Call && n.a!.str === "assign")) file.ask(file.byKey.get(keyOf("e", n.pos, n.end)));
      if (n.kind === K.Decl && n.c === null && (isBlank(n.b) || (n.b !== null && src.slice(n.b.end, n.end).trimStart().startsWith("satisfies")))) file.ask(file.byKey.get(keyOf("d", n.a!.pos, 0)));
      for (const it of namesOfVar(n.kind === K.ForOf || n.kind === K.ForIn ? n.a! : n)) file.ask(file.byKey.get(keyOf("d", it.pos, 0)));
      if (n.kind === K.ForOf || n.kind === K.ForIn) return visit(n.b!), visit(n.d!), n;
      each(n, visit);
      return n;
    };
    visit(program);
    file.banWhatIsBlind(program, []);
    return file.after(src);
  }

  /** Moves the types from the end of the module to where they belong. */
  apply(m: Module, isUntyped: boolean, isGuest: boolean, isMixed: boolean): void {
    const file = this.files.get(m.path);
    if (file === undefined) return;
    const told = new Map<Hint, Node>(), types = m.ast.list.filter(s => s.kind === K.TypeAlias && s.pos >= file.length);
    for (const s of types) m.ast.list.splice(m.ast.list.lastIndexOf(s), 1);
    const far = (n: Node): Node => {
      each(n, far);
      const texts = new Set<string>(), once = n.kind === K.TUnion && !isGuest ? n.list.filter(t => texts.size < texts.add(m.src.slice(t.pos, t.end)).size) : [];
      if (once.length === 1) return once[0];
      if (once.length > 1 && once.length < n.list.length) (n.list.length = 0), n.list.push(...once);
      if (n.kind !== K.TRef || n.str !== "$from" || n.targs.length !== 2 || n.targs[0].a?.kind !== K.Str) return n;
      n.targs[1].raw = n.targs[0].a!.str;
      return n.targs[1];
    };
    for (const [i, h] of file.asked.entries()) if (!h.isBanned && !h.isPutAway && !isEmptyList(types[i].a!)) told.set(h, (types[i].a = far(types[i].a!)));
    m.ast.list.push(...types.filter(s => s.str !== "$"));
    m.written = file.length;
    if ((!isUntyped || isMixed) && !isGuest && !this.asksAll) m.seen = new Map<number, Gc<Found[]>>();
    m.anchors = file.asked.flatMap(h => [h.at, h.start]);
    const by = (key: string): Node | null => (file.byKey.has(key) ? (told.get(file.byKey.get(key)!) ?? null) : null);
    const targets = new Set<Node>(), methods = new Set<Node>(), named = new Set<Node>(), fixed = new Set<Node>(), blocks: Node[] = [], early: [Node, string][] = [];
    const parameters = new Set<string>();
    const visit = (given: Node): Node => {
      if (given.pos >= file.length) return given;
      if (given.kind === K.Func || given.kind === K.Class || given.kind === K.TypeAlias || given.kind === K.Interface) for (const t of given.targs) parameters.add(t.str);
      const self = given.kind === K.Object ? firstThis(given) : null;
      for (const [at, name] of given.kind === K.Func ? file.early.slice() : []) {
        const block = at !== given.pos ? undefined : blocks.findLast(b => (isGuest ? declarationOf(b, name) : nameIn(b, name)) !== null);
        if (block === undefined || early.some(([other, known]) => other === block && known === name)) continue;
        early.push([block, name]);
        if (file.ask(file.byKey.get(keyOf("d", nameIn(block, name)!.pos, 0)))) this.isWiser = true;
      }
      if (given.kind === K.Block) blocks.push(given);
      if (given.kind === K.Member && given.has(F.Method | F.Getter | F.Setter | F.Ctor)) methods.add(given.b!);
      if (given.kind === K.FuncDecl || (given.kind === K.Prop && given.has(F.Method | F.Getter | F.Setter))) named.add(given.kind === K.Prop ? given.b! : given.a!);
      const own = !methods.has(given) ? ownThis(given) : null, type = self === null ? null : by(keyOf("x", self.pos, self.end));
      const called = given.kind === K.Call && !isGuest && callsItself(given.a!) ? given.a!.str : "", n = annotated(given);
      if (called !== "") callByName(given, called);
      if (given.kind === K.Block) blocks.pop();
      if (own !== null && by(keyOf("x", own.pos, own.end)) !== null) declareThis(n, by(keyOf("x", own.pos, own.end))!);
      if (!methods.has(n) && !named.has(n) && callsItself(n)) return declared(n);
      if (n.kind !== K.Object) return n;
      if (type !== null && !m.expected.has(n)) m.expected.set(n, type);
      return withoutAccessors(n);
    };
    const annotated = (n: Node): Node => {
      if (n.kind === K.Assign || n.kind === K.Update || n.kind === K.AssignPat || n.kind === K.Rest || n.kind === K.Call || n.kind === K.Tagged || n.kind === K.Member || (n.kind === K.Unary && n.op === T.Delete)) targets.add(n.a!);
      if (n.kind === K.Ident && targets.has(n) && by(keyOf("d", n.pos, 0)) !== null) m.expected.set(n, by(keyOf("d", n.pos, 0))!);
      if (n.kind === K.Dot && n.a!.kind === K.Ident && n.a!.str === "Symbol") return n;
      if (n.kind === K.ArrayPat) for (const part of n.list) targets.add(part);
      if (n.kind === K.ObjectPat) for (const part of n.list) if (part.b !== null) targets.add(part.b);
      const type = n.kind >= K.TRef && n.kind <= K.TOpaque ? (by(keyOf("T", n.pos, n.end)) ?? by(keyOf("t", n.pos, n.end))) : null;
      const shown = n.str === "Readonly" ? (n.targs.at(0) ?? n) : n;
      if (type?.kind === K.TObject) type.str ||= m.src.slice(shown.pos, Math.min(shown.end, shown.pos + 40));
      if (type?.kind === K.TObject && type.list.length === 0 && !isGuest && mentions(n, [...parameters])) return anyAt(n);
      if (type !== null) return type;
      const flat = n.kind === K.Interface ? file.within(n, "i") : undefined;
      if (flat !== undefined && told.has(flat)) {
        n.kind = K.TypeAlias;
        n.a = told.get(flat)!;
        n.list.length = n.more().list2.length = 0;
        return n;
      }
      for (const it of isUntyped || isGuest ? [] : namesOfVar(n.kind === K.ForOf || n.kind === K.ForIn ? n.a! : n)) m.vars.set(it.pos, by(keyOf("d", it.pos, 0)) ?? anyAt(it));
      if (!isUntyped && !isGuest && namesOfVar(n).some(it => file.early.some(([, name]) => name === it.str))) n.flags |= F.Moved;
      if (n.kind === K.ForOf && n.a!.kind === K.Var && n.a!.list[0].a!.kind !== K.Ident) visit(n.a!.list[0].a!);
      if (n.kind === K.ForOf || n.kind === K.ForIn) return (n.b = visit(n.b!)), (n.d = visit(n.d!)), n;
      if (n.kind === K.Var && n.op === T.Const && blocks.length > 0) for (const d of n.list) if (d.a!.kind === K.Ident && d.c === null && d.b !== null && isFound(d.b) && !file.early.some(([, name]) => name === d.a!.str)) fixed.add(d);
      for (const e of file.isForced(n) ? n.list.filter(isToLiteral) : []) {
        const name = e.b!.a!.kind === K.Str ? "string" : "number";
        (e.b = anyAt(e)).str = name;
      }
      each(n, visit);
      if (fixed.has(n)) return n.b!.kind !== K.As && by(keyOf("d", n.a!.pos, 0)) !== null ? ((n.b = toldCast(n.b!, by(keyOf("d", n.a!.pos, 0))!)), n) : n;
      if (n.kind === K.Func && !n.has(F.Ctor | F.Setter)) n.b ??= by(keyOfResult(n));
      else if (n.kind === K.Decl || n.kind === K.Param || (n.kind === K.Member && !n.has(F.Method | F.Getter | F.Setter))) n.c ??= n.a === null || (n.kind === K.Decl && n.b?.kind === K.As && n.b!.b !== null && !n.b!.has(IS_TOLD)) || (n.kind === K.Decl && isUntyped && n.b?.kind === K.Func && n.b!.targs.length > 0 && n.b!.b !== null) ? null : by(keyOf("d", n.a.pos, 0));
      if ((n.kind === K.Param || n.kind === K.Decl) && n.c === null && file.byKey.get(keyOf("d", n.a!.pos, 0))?.isGivenUp === true) n.c = anyAt(n);
      const isBlank = n.kind === K.Decl && n.c === null && n.a!.kind === K.Ident && n.b?.kind === K.Array && n.b!.list.length === 0 && !isGuest && !isUntyped && !file.byKey.has(keyOf("d", n.a!.pos, 0));
      if (isBlank && getsAnything(blocks.at(-1) ?? m.ast, n.a!.str, e => (e.kind === K.As ? e.b?.str : file.byKey.get(keyOf(e.kind === K.Call ? "e" : "x", e.pos, e.end))?.text) === "any")) (n.c = new Node(K.TArray, n.pos)).a = anyAt(n);
      const expected = n.kind === K.Call || n.kind === K.New ? by(keyOf("e", n.pos, n.end)) : n.kind === K.Array || n.kind === K.Object ? by(keyOf("c", n.pos, n.end)) : null;
      if (expected?.kind === K.TFunc && isBound(n, m.ast) && passesAll(n, expected!, m.ast)) return withoutBind(n, expected!, m.ast);
      if ((n.kind === K.Block || n.kind === K.Program) && !isUntyped) for (const s of withProperties(n)) gatherProperties(n, s);
      const gathered = n.kind === K.Call && expected !== null && !isUntyped ? assignedTo(n, expected, blocks.at(-1) ?? m.ast) : n;
      if (expected !== null) m.expected.set(gathered, expected);
      const aside = n.kind === K.Call && (!isUntyped || isMixed) && !isGuest && file.byKey.get(keyOf("e", n.pos, n.end))?.isBanned === false ? by(keyOf("E", n.pos, n.end)) : null;
      if (aside !== null) m.direct.set(n, aside);
      if (gathered !== n) return gathered;
      const given = n.kind === K.Call && n.targs.length === 0 ? by(keyOf("a", n.pos, n.end)) : null;
      if (given !== null) n.more().targs.push(...given.list);
      const isReference = n.kind === K.Ident || n.kind === K.This || n.kind === K.Dot || n.kind === K.Index;
      const narrow = targets.has(n) || (n.kind === K.This && m.ast.list.every(s => s.kind !== K.ClassDecl && s.a?.kind !== K.ClassDecl)) || n.has(F.Optional) ? null : isReference ? by(keyOf("x", n.pos, n.end)) : n.kind === K.Call && n.a!.kind !== K.Super ? expected : null;
      const said = (isUntyped && !isMixed) || isGuest ? undefined : file.byKey.get(keyOf(n.kind === K.Call ? "e" : "x", n.pos, n.end));
      const openAs = (e: Node | null): string | undefined => (e === null ? undefined : m.open.get(e.kind === K.As && e.has(IS_TOLD) ? e.a! : e));
      if ((isReference || n.kind === K.Call) && said?.isBanned === false && (said!.text === "unknown" || said!.text === "any" || parameters.has(said!.text))) m.open.set(n, parameters.has(said!.text) ? said!.text : "any");
      if (n.kind === K.As && !isUntyped && !isGuest && n.b?.kind === K.TRef && (n.b!.str === "unknown" || n.b!.str === "any")) m.open.set(n, "any");
      if (n.kind === K.Cond ? openAs(n.b) === "any" || openAs(n.c) === "any" : n.kind === K.Logical && (openAs(n.b) === "any" || (openAs(n.a) === "any" && n.op !== T.AndAnd))) m.open.set(n, "any");
      for (const d of n.kind === K.Var && n.op !== T.Const ? n.list.slice() : []) if (d.c === null && d.a!.kind === K.Ident && openAs(d.b) !== undefined) (d.c = anyAt(d)).str = openAs(d.b)!;
      if (n.kind === K.Func && n.b === null && n.has(F.ExprBody) && !n.has(F.Async) && n.list.length === 0 && openAs(n.a) === "any") n.b = anyAt(n);
      return narrow === null ? n : toldCast(n, narrow);
    };
    visit(m.ast);
    for (const [block, name] of isUntyped ? [] : early) isGuest ? declareEarly(block, name) : declareAhead(block, name, by(keyOf("d", nameIn(block, name)!.pos, 0)));
  }


  noteEarly(m: Module, f: Node, name: string): boolean {
    const file = this.files.get(m.path);
    if (file === undefined || file.early.some(([at, known]) => at === f.pos && known === name)) return false;
    file.early.push([f.pos, name]);
    return (this.isWiser = true);
  }

  /** Types are of no use any more. */
  isIdle = false;

  private toAsk(m: Module): Hinted | undefined {
    return this.isIdle ? undefined : this.files.get(m.path);
  }

  askForResult(m: Module, f: Node): boolean {
    const file = this.toAsk(m), isNew = file?.ask(file!.byKey.get(keyOfResult(f))) === true;
    this.isWiser ||= isNew;
    return isNew;
  }

  askForCall(m: Module, n: Node): void {
    const file = this.toAsk(m);
    if (file?.ask(file!.byKey.get(keyOf(n.kind === K.Call ? "e" : "x", n.pos, n.end))) === true) this.isWiser = true;
  }

  askForDeclaration(m: Module, name: Node): void {
    const file = this.toAsk(m);
    if (file?.ask(file!.byKey.get(keyOf("d", name.pos, 0))) === true) this.isWiser = true;
  }

  askIfNumber(m: Module, name: Node): void {
    const file = this.toAsk(m), h = file?.byKey.get(keyOf("d", name.pos, 0));
    if (h?.text === "number" && file!.ask(h)) this.isWiser = true;
  }

  askForType(m: Module, n: Node): void {
    const file = this.toAsk(m);
    if (file === undefined) return;
    if (n.pos >= file.length) return this.ban(file, n.pos);
    const exact = file.byKey.get(keyOf("t", n.pos, n.end));
    if (file.ask(exact) || ((exact === undefined || exact.isBanned || exact.at < 0) && file.ask(file.byKey.get(keyOf("T", n.pos, n.end))))) this.isWiser = true;
  }

  askForLiteral(m: Module, n: Node): boolean {
    const file = this.toAsk(m), isNew = file?.ask(file!.byKey.get(keyOf("c", n.pos, n.end))) === true;
    this.isWiser ||= isNew;
    return isNew;
  }

  askForInterface(m: Module, n: Node): void {
    const file = this.toAsk(m);
    if (file?.ask(file!.within(n, "i")) === true) this.isWiser = true;
  }

  askForVariable(m: Module, d: Node): void {
    const file = this.toAsk(m);
    if (file?.ask(file!.byKey.get(keyOf("d", d.a!.pos, 0))) === true) this.isWiser = true;
  }

  /** Whether there is a type to be had for the variable */
  canTell(m: Module, d: Node): boolean {
    const h = this.toAsk(m)?.byKey.get(keyOf("d", d.a!.pos, 0));
    return h !== undefined && !h.isBanned && (h.at < 0 ? !h.isWanted : h.isPutAway);
  }

  giveUpOn(m: Module, d: Node): void {
    const told = this.files.get(m.path)?.byKey, key = keyOf("d", d.a!.pos, 0);
    if (told?.has(key) === false && d.a!.end > d.a!.pos) told!.set(key, new Hint("d", d.a!.pos, d.a!.end, "any")).get(key)!.isBanned = true;
    const hint = told?.get(key);
    if (hint === undefined || !hint.isBanned || hint.isGivenUp) return;
    hint.isGivenUp = this.isWiser = true;
  }

  takenFor(m: Module, n: Node): string {
    return this.files.get(m.path)?.byKey.get(keyOf("x", n.pos, n.end))?.text ?? "";
  }

  /** For TypeScript it is there, whatever `isOpen` names are */
  takesForThere(m: Module, n: Node, isOpen: (name: string) => boolean): boolean {
    const text = this.takenFor(m, n);
    if (text === "" || ["undefined", "void", "any", "unknown", "never", "this"].includes(text)) return false;
    let depth = 0, word = "";
    for (const c of text + " ") {
      const isPart = (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_" || c === "$";
      if (isPart) word += c;
      else if (depth === 0 && (word === "undefined" || word === "void" || word === "extends" || isOpen(word))) return false;
      if (!isPart) word = "";
      if (c === "{" || c === "[" || c === "<") depth++;
      if (c === "}" || c === "]" || (c === ">" && depth > 0)) depth--;
    }
    return true;
  }

  has(m: Module): boolean {
    return this.files.has(m.path);
  }

  private ban(file: Hinted, pos: int): void {
    const wrong = file.asked.findLast(h => h.at <= pos)!;
    this.isWiser ||= !wrong.isBanned;
    wrong.isBanned = true;
    if (wrong.kind === "t") file.ask(file.byKey.get(keyOf("T", wrong.start, wrong.end)));
  }

  /** There is an error at `pos`. What begins there is asked for, then all of the statement, the function, and what is declared elsewhere. */
  askAbout(m: Module, pos: int, isHurried: boolean, isOfUnknown: boolean, agrees: (type: Node, found: Found) => boolean): boolean {
    const file = this.files.get(m.path)!, above = new Set<number>();
    if (pos >= file.length) return this.ban(file, pos), true;
    /** 0: none, 1: it cannot be told, 2: it says something else than has been found */
    const worth = (h: Hint, isFar: boolean): int => {
      if (h.isWanted && !h.isPutAway) return 0;
      if (m.seen === null) return 2;
      if (h.kind === "x" && (h.text === "any" || h.text === "unknown")) return 0;
      const place = placeOfHint(h.kind, h.start, h.end), found = "xdrRec".includes(h.kind) ? m.seen.get(place) : undefined;
      if (found === undefined) return isFar && !above.has(place) ? 0 : 1;
      if (!isOnlyType("type $=" + h.text)) return 0;
      if (h.text.includes("(never)[]") && !found.some(each => ["never", "unknown"].some(word => each.type.toString().includes(word)))) return 0;
      const type = parseModule("type $=" + h.text, true).list[0].a!;
      return found.every(each => agrees(type, each)) ? 0 : 2;
    };
    const ask = (fits: (h: Hint) => boolean, isFar: boolean, isGuess: boolean = true): boolean => {
      const all = new Map<Hint, int>(file.all.filter(fits).map((h): [Hint, int] => [h, worth(h, isFar)]));
      return (!isOfUnknown || [...all.values()].includes(2)) && file.askAll(h => (all.get(h) ?? 0) > 0, isGuess);
    };
    let isNew = ask(h => h.start === pos && h.kind !== "T", false, false) || ask(h => h.start === pos, false, false);
    const around: Node[] = [], patterns: Node[] = [];
    let name = "";
    const visit = (n: Node): Node => {
      if (n.pos > pos || pos >= n.end) return n;
      if (n.kind === K.Ident && n.pos === pos) name = n.str;
      for (const kind of "rRec") above.add(placeOfHint(kind, n.pos, n.end));
      for (const it of n.kind === K.Func ? n.list.slice() : [n]) if (it.a !== null) above.add(placeOfHint("d", it.a.pos, 0));
      if (n.kind === K.Func || (n.kind >= K.Var && n.kind < K.TRef && n !== m.ast)) around.unshift(n);
      each(n, visit);
      return n;
    };
    each(m.ast, visit);
    const binding = (n: Node): Node => {
      if (n.kind === K.ArrayPat && n.end <= pos && n.list.some(e => e.kind === K.Ident && e.str === name)) patterns.push(n);
      if (n.pos <= pos) each(n, binding);
      return n;
    };
    if (name !== "" && m.seen !== null && around.length > 0) binding(around.at(-1)!);
    for (const n of patterns.slice(-1)) isNew = ask(h => h.kind === "d" && h.start > n.pos && h.start < n.end, true, false) || isNew;
    const here = file.byKey.get(keyOf("d", pos, 0)), isLacking = m.seen !== null && here?.isWanted === true && here!.at < 0 && !m.seen.has(placeOfHint("d", pos, 0));
    isNew ||= isLacking;
    const alike = (n: Node): Node => {
      if (n.kind === K.Param && n.c === null && n.b === null && !m.seen!.has(placeOfHint("d", n.a!.pos, 0))) file.ask(file.byKey.get(keyOf("d", n.a!.pos, 0)));
      if (n.kind !== K.Block) each(n, alike);
      return n;
    };
    if (isLacking && around.at(0)?.kind === K.Func && around[0].list.some(p => p.pos === pos) && around.length > 1 && around[1].kind !== K.Func) alike(around[1]);
    for (const n of isHurried ? around.filter((_, i) => i === 0 || i === around.length - 1) : around.slice()) isNew ||= ask(h => !"tTi".includes(h.kind) && (h.kind !== "x" || n === around[0]) && h.start >= n.pos && h.end <= n.end, n !== around[0]);
    isNew ||= ask(h => h.kind === "d" || h.kind === "r", true);
    this.isWiser ||= isNew;
    return isNew;
  }

  /** What begins at `pos` has been found to be `unknown`. Whether the next round knows better */
  askForOpen(m: Module, pos: int): boolean {
    const file = this.files.get(m.path), isOpen = (h: Hint): boolean => m.seen!.get(placeOfHint(h.kind, h.start, h.end))?.some(each => each.type.kind === TK.Any) === true;
    const all = file === undefined || m.seen === null ? [] : file.all.filter(h => h.start === pos && "xe".includes(h.kind) && (h.at < 0 || h.isPutAway) && !h.isBanned && h.text !== "any" && h.text !== "unknown" && isOpen(h) && isOnlyType("type $=" + h.text));
    for (const h of all) if (file!.ask(h)) this.isWiser = true;
    return all.length > 0;
  }

  /** Whether there is a type to be had for something that has been found to be `unknown` */
  knowsMore(m: Module, agrees: (type: Node, found: Found) => boolean): boolean {
    const file = this.files.get(m.path);
    if (file === undefined || m.seen === null) return file !== undefined;
    return file.all.some(h => {
      const found = h.isBanned || (h.at >= 0 && !h.isPutAway) || !"xdrRec".includes(h.kind) ? [] : (m.seen!.get(placeOfHint(h.kind, h.start, h.end))?.filter(each => each.type.toString().includes("unknown")) ?? []);
      return found.length > 0 && h.isWanted && isOnlyType("type $=" + h.text) && found.some(each => !agrees(parseModule("type $=" + h.text, true).list[0].a!, each));
    });
  }

  /** Also for what seems to be known */
  asksAll = false;

  private doubts = 0;

  /** The hint that is nearest to an error goes. */
  doubt(m: Module, pos: int, misfit: Node | null): void {
    const file = this.files.get(m.path);
    if (file === undefined) return;
    let nearest = misfit;
    const visit = (n: Node): Node => {
      if (n.pos > pos || pos >= n.end) return n;
      const isSet = n.kind === K.Decl && n.b !== null && n.b.pos <= pos && !isBlank(n.b), isResult = n.kind === K.Func && n.a !== null && n.a.pos <= pos && !n.has(F.Async | F.Star);
      for (const type of [isSet ? n.c : isResult || (n.kind === K.As && n.has(IS_TOLD)) ? n.b : null, m.expected.get(n) ?? null]) if (type !== null && type.pos >= file.length) nearest = type;
      each(n, visit);
      return n;
    };
    if (misfit === null) each(m.ast, visit);
    if (nearest !== null && nearest.pos >= file.length) this.ban(file, nearest.pos);
  }

  mayDoubt(): boolean {
    return ++this.doubts <= 8;
  }

  /** For the names of which the type takes one test */
  askForPlainNames(): void {
    for (const path of this.files.keys()) this.askForPlainNamesIn(path, 0, 2 ** 31);
    this.asksPlain = true;
  }

  askForPlainNamesIn(path: string, from: int, to: int): void {
    this.files.get(path)?.askAll(h => h.kind === "d" && h.start >= from && h.start < to && ["number", "string", "boolean"].includes(h.text));
  }

  private asksPlain = false;

  beginAgain(): void {
    this.rounds = 0;
    for (const file of this.files.values()) for (const h of file.asked) h.isPutAway = h.isGuess;
  }

  /** Whether more is known than when this was last asked */
  hasNews(): boolean {
    const was = this.isWiser && ++this.rounds < 60;
    this.isWiser = false;
    return was;
  }
}
