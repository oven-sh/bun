"use dough";
import { F, K, Node, T, isOfLibrary, isTaken } from "./ast.ts";
import { Names, declaredNames } from "./names.ts";
import { allDeclared, pathOf } from "./sugar.ts";

const KNOWN_BY_NAME = new Set<string>(
  ("undefined NaN Infinity Symbol Array Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Float32Array Float64Array " +
    "BigUint64Array BigInt64Array").split(" "),
);

const WELL_KNOWN = ["asyncDispose", "asyncIterator", "toPrimitive", "toStringTag"];

/** A static method of the library that makes what `this` makes */
export function asksThis(n: Node): boolean {
  return n.kind === K.Dot && makesBy(n.a!, n.str);
}

const LISTS = " Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ").map(kind => kind + "Array");

function makesBy(owner: Node, name: string): boolean {
  return owner.kind === K.Ident && (owner.str === "Promise" ? " resolve reject all allSettled race any withResolvers try " : LISTS.includes(owner.str) ? " of from fromAsync " : "").includes(" " + name + " ");
}

const OF_HOSTS = new Map<string, string>([
  ["crypto", " getRandomValues randomUUID timingSafeEqual "],
  ["crypto.subtle", " digest sign verify encrypt decrypt generateKey importKey exportKey deriveBits deriveKey wrapKey unwrapKey "],
  ["performance", " toJSON getEntries getEntriesByType getEntriesByName mark clearMarks measure clearMeasures "],
  ["process", " addListener on once prependListener prependOnceListener removeListener removeAllListeners off emit eventNames listenerCount listeners rawListeners setMaxListeners getMaxListeners "],
]);

/** A method that throws unless it is called on that object */
export function needsOwner(owner: string, name: string): boolean {
  return OF_HOSTS.get(owner)?.includes(" " + name + " ") === true;
}

/** Finds what JavaScript gives a meaning that the compiler would not. */
export class Subset {
  private readonly names = new Names();
  private readonly withItsOwner = new Set<Node>();
  private readonly declared = new Set<string>();
  constructor(
    private readonly refuse: (what: string, at: Node) => void,
    /** JavaScript defines what is only declared. */
    private readonly isGuest: boolean,
    private readonly isUsual: boolean,
    private readonly erases: boolean,
    private readonly isErased: (at: Node) => boolean,
  ) {}

  private declares(n: Node): void {
    const names = new Set<string>();
    declaredNames(n, names);
    for (const name of names) if (KNOWN_BY_NAME.has(name)) this.refuse("'" + name + "' cannot be declared", n);
  }

  private member(m: Node): void {
    if (m.kind === K.StaticBlock) return this.refuse("A static block is not supported", m);
    if (m.list.length > 0) this.refuse("Decorators are not supported", m);
    if (m.has(F.Accessor)) this.refuse("'accessor' is not supported", m);
    const key = m.a!;
    const isSymbol = key.kind === K.Dot && key.a!.kind === K.Ident && key.a!.str === "Symbol" && (key.str === "dispose" || key.str === "iterator" || (this.isUsual && WELL_KNOWN.includes(key.str)));
    const isText = key.kind === K.Str && !isTaken(key.str) && (!m.has(F.Method | F.Getter | F.Setter | F.Static) || m.has(F.Ctor));
    if (m.has(F.Computed) ? !isSymbol && !(this.isUsual && !this.isGuest && (key.kind === K.Ident || key.kind === K.Call || key.str === "custom")) : key.kind !== K.Ident && !isText) this.refuse("This kind of name is not supported", m);
    if (isSymbol && m.has(F.Getter) && key.str.endsWith("ispose")) this.refuse("This has to be a method", m);
    if (key.str === "__proto__" || isOfLibrary(key.str) || (m.has(F.Static) && !m.has(F.Method) && key.str === "name")) this.refuse("This name has a meaning of its own", m);
  }

  private property(p: Node, inPattern: boolean): void {
    if (p.kind !== K.Prop) return;
    if (p.has(F.Computed) && !this.isUsual) this.refuse("A computed key needs a Map", p);
    if (this.isErased(p) && !(p.has(F.Shorthand) && p.a!.str === "__proto__" && !inPattern)) return;
    if (p.has(F.Getter | F.Setter)) this.refuse("An accessor needs a class", p);
    if (p.a!.kind === K.BigInt || (inPattern && p.a!.kind === K.Num && !p.has(F.Computed)) || (p.a!.str === "__proto__" && !(this.isUsual && !inPattern && p.b!.kind === K.Null)) || (isTaken(p.a!.str) && p.a!.kind !== K.Ident && !p.has(F.Computed)) || isOfLibrary(p.a!.str)) this.refuse("This key is not supported", p);
  }

  private func(n: Node, isExpression: boolean): void {
    if (n.has(F.Async) && n.has(F.Star) && !this.isUsual) this.refuse("Async generators are not supported", n);
    if (isExpression && n.str !== "" && this.names.of(n).used.includes(n.str)) this.refuse("Declare this function to call it by its name", n);
    for (const p of n.list) {
      if (p.list.length > 0) this.refuse("Decorators are not supported", p);
      if (p.has(F.ParamProp) && isOfLibrary(p.a!.str)) this.refuse("This name has a meaning of its own", p);
      this.declares(p);
    }
    for (const p of n.list) this.walk(p);
    this.walk(n.a);
  }

  /** A signature without a body is followed by another one, or by the function. */
  private overloads(list: Node[]): void {
    const inner = (s: Node): Node => (s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s);
    for (let i = 0; i < list.length; i++) {
      const s = inner(list[i]);
      if (s.kind === K.TypeAlias || s.kind === K.Interface) continue;
      if (s.kind === K.Enum && list.some(other => inner(other) !== s && inner(other).kind === K.Enum && inner(other).str === s.str)) this.refuse("This enum is declared more than once", s);
      const next = i + 1 < list.length ? inner(list[i + 1]) : null;
      const isOverload = s.kind === K.FuncDecl && next !== null && next.kind === K.FuncDecl && next.a!.str === s.a!.str;
      if (this.isGuest && s.has(F.Declare) && [K.FuncDecl, K.ClassDecl, K.Var, K.Empty].includes(s.kind)) continue;
      if (s.has(F.Declare) || (s.kind === K.FuncDecl && s.a!.has(F.Declare) && !isOverload)) this.refuse("Nothing defines this", s);
    }
  }

  private failsAlone(owner: Node, name: string): boolean {
    const path = pathOf(owner);
    return this.isUsual && !this.isGuest && needsOwner(path, name) && !this.declared.has(path.split(".")[0]);
  }

  program(n: Node): void {
    if (this.isUsual) allDeclared(n, this.declared);
    for (const s of n.list) if (s.kind === K.Var && s.op === T.Using) this.refuse("'using' needs a block around it", s);
    this.overloads(n.list);
    for (const s of n.list) this.walk(s);
  }

  private walk(n: Node | null): void {
    if (n === null || n.kind >= K.TRef || n.kind === K.TypeAlias || n.kind === K.Interface) return;
    switch (n.kind) {
      case K.Func:
        return this.func(n, true);
      case K.FuncDecl:
        this.declares(n);
        return this.func(n.a!, false);
      case K.ClassDecl:
        this.declares(n);
        if (n.a!.c !== null) this.refuse("Decorators are not supported", n);
        break;
      case K.Member:
        if (this.erases && (n.has(F.Declare) || (n.a!.str.startsWith("$") && !n.has(F.Computed)))) this.refuse("This member needs a class that is open", n);
      case K.StaticBlock:
        this.member(n);
        break;
      case K.Object:
      case K.ObjectPat:
        for (const p of n.list) this.property(p, n.kind === K.ObjectPat);
        break;
      case K.Var:
        if (n.op === T.Var && !n.has(F.Declare)) this.refuse("Write 'let' in place of 'var'", n);
        if (n.has(F.Async)) this.refuse("'await using' is not supported", n);
        this.declares(n);
        break;
      case K.For:
      case K.ForIn:
      case K.ForOf:
        if (n.has(F.Async)) this.refuse("'for await' is not supported", n);
        if (n.a !== null && n.a.kind === K.Var && n.a.op === T.Using) this.refuse("'using' needs a block around it", n);
        break;
      case K.Labeled:
        if (n.a!.kind === K.Labeled || n.a!.kind === K.FuncDecl) this.refuse("This cannot have a label", n);
        break;
      case K.Block:
      case K.Case:
        this.overloads(n.list);
        break;
      case K.Try:
        if (n.b !== null) this.declares(n.b);
        break;
      case K.Import:
        if (n.raw !== "") this.refuse("This kind of import is not supported", n);
        for (const spec of n.list) if (KNOWN_BY_NAME.has(spec.raw)) this.refuse("'" + spec.raw + "' cannot be declared", n);
        return;
      case K.Enum:
        if (KNOWN_BY_NAME.has(n.str)) this.refuse("'" + n.str + "' cannot be declared", n);
        break;
      case K.Namespace:
        return this.refuse("A namespace needs a module", n);
      case K.Call:
        this.withItsOwner.add(n.a!);
        if (n.a!.kind === K.Dot && n.a!.a!.kind === K.Dot && pathOf(n.list.at(0)) !== "" && pathOf(n.list.at(0)) === pathOf(n.a!.a!.a)) this.withItsOwner.add(n.a!.a!);
        for (const e of n.list) if (asksThis(e) && e.a!.str === "Array") this.withItsOwner.add(e);
        break;
      case K.Unary:
        if (n.op === T.Typeof && n.a!.kind === K.Dot && this.failsAlone(n.a!.a!, n.a!.str)) this.withItsOwner.add(n.a!);
        break;
      case K.Decl:
        if (this.isUsual && n.a!.kind === K.ObjectPat && n.b !== null && n.b.str !== "Array" && n.a!.list.some(p => makesBy(n.b!, p.a!.str)) && !this.isErased(n)) this.refuse("This depends on what it is called on", n);
        if (n.a!.kind === K.ObjectPat && n.b !== null && n.a!.list.some(p => this.failsAlone(n.b!, p.a!.str))) this.refuse("This depends on what it is called on", n);
        break;
      case K.Dot:
        if (((this.isUsual && asksThis(n) && !this.isErased(n)) || this.failsAlone(n.a!, n.str)) && !this.withItsOwner.has(n)) this.refuse("This depends on what it is called on", n);
        break;
      case K.Ident:
        if (n.str === "eval" || n.str === "arguments") this.refuse("'" + n.str + "' is not supported", n);
        break;
      default:
        break;
    }
    if ((n.kind !== K.Prop && n.kind !== K.Member) || n.has(F.Computed)) this.walk(n.a);
    this.walk(n.b);
    this.walk(n.c);
    this.walk(n.d);
    for (const e of n.list) this.walk(e);
  }
}
