"use dough";
import { F, K, Node, T } from "./ast.ts";
import { isIdContinue, isIdStart } from "./unicode.ts";

/** What a function uses of the scopes around it. */
export class FreeNames {
  readonly used: string[] = [];
  readonly assigned = new Set<string>();
  /** Every name that is assigned anywhere inside, whoever declares it. */
  readonly anyAssigned = new Set<string>();
  /** Every name that a nested function assigns and does not declare. */
  readonly shared = new Set<string>();
  /** What nested functions use. */
  readonly captured = new Set<string>();
  /** What `shift` is called on, and what has any use but that, `push(x)` and `length`. */
  readonly shifted = new Set<string>();
  readonly whole = new Set<string>();
  /** What a loop only appends to, and what is assigned by anything but a statement `x = y` or `x += y`. */
  readonly grown = new Set<string>();
  readonly odd = new Set<string>();
  /** What is compared, asked for a member, or the first argument of what may only look at it. */
  readonly looked = new Set<string>();
  /** Of an arrow function: the variables around it that nothing assigns once it has been made. */
  readonly settled = new Set<string>();
  /** Of a function that is returned at the end of another: what it assigns and no other function mentions. */
  readonly alone = new Set<string>();
  suspends = false;
}

function stemOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
}

/** What Bun's transpiler calls the function that a file exports without a name */
export function defaultNameIn(path: string): string {
  const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
  const stem = stemOf(path) === "index" && folder !== "" ? stemOf(folder) : stemOf(path);
  let name = stem !== "" && isIdStart(stem.codePointAt(0)!) ? "" : "_";
  let isApart = false;
  for (const c of stem) {
    const fits = isIdContinue(c.codePointAt(0)!);
    if (fits) name += isApart ? "_" + c : c;
    isApart = !fits;
  }
  return name + (isApart ? "__default" : "_default");
}

export function declaredNames(p: Node, into: Set<string>): void {
  switch (p.kind) {
    case K.Ident:
      into.add(p.str);
      break;
    case K.This:
      into.add("this");
      break;
    case K.Param:
    case K.Decl:
    case K.AssignPat:
    case K.Rest:
    case K.As:
    case K.NonNull:
      declaredNames(p.a!, into);
      break;
    case K.Prop:
      declaredNames(p.b!, into);
      break;
    case K.ArrayPat:
    case K.ObjectPat:
    case K.Var:
      for (const e of p.list) declaredNames(e, into);
      break;
    case K.FuncDecl:
    case K.ClassDecl:
      into.add(p.a!.str);
      break;
    default:
      break;
  }
}

class Frame {
  readonly names = new Set<string>();
  /** By name: the arrow functions so far that take it for settled, and the outermost loop inside of the frame that has assigned it last. */
  readonly trusting = new Map<string, FreeNames[]>();
  readonly assignedIn = new Map<string, Loop>();
  constructor(readonly depth: int) {}
}

const LOOKING = "get has set add Number parseInt parseFloat".split(" ");

class Loop {
  readonly appended = new Set<string>();
  readonly read = new Set<string>();
}

class Walker {
  readonly frames: Frame[] = [];
  readonly loops: Loop[] = [];
  readonly seen = new Set<string>();
  constructor(
    readonly out: FreeNames,
    readonly cache: Names,
  ) {}

  isDeclared(name: string): boolean {
    for (const f of this.frames) if (f.names.has(name)) return true;
    return false;
  }

  use(name: string): void {
    if (this.seen.has(name) || this.isDeclared(name)) return;
    this.seen.add(name);
    this.out.used.push(name);
  }

  loop(n: Node): void {
    const l = new Loop();
    this.loops.push(l);
    this.children(n);
    this.loops.pop();
    for (const name of l.appended) if (!l.read.has(name)) this.out.grown.add(name);
  }

  assign(target: Node, isOdd: boolean = true): void {
    const names = new Set<string>();
    if (target.kind === K.Dot && target.a!.kind === K.Ident) this.out.whole.add(target.a!.str);
    declaredNames(target, names);
    for (const name of names) {
      this.out.anyAssigned.add(name);
      if (isOdd) this.out.odd.add(name);
      const f = this.frames.findLast(f => f.names.has(name));
      if (f === undefined) {
        this.out.assigned.add(name);
        continue;
      }
      for (const arrow of f.trusting.get(name) ?? []) arrow.settled.delete(name);
      if (f.depth < this.loops.length) f.assignedIn.set(name, this.loops[f.depth]);
    }
  }

  trust(arrow: FreeNames, name: string): void {
    const f = this.frames.findLast(f => f.names.has(name));
    if (f === undefined || (f.depth < this.loops.length && f.assignedIn.get(name) === this.loops[f.depth])) return;
    arrow.settled.add(name);
    const others = f.trusting.get(name);
    if (others === undefined) f.trusting.set(name, [arrow]);
    else others.push(arrow);
  }

  open(): Frame {
    const f = new Frame(this.loops.length);
    this.frames.push(f);
    return f;
  }

  block(n: Node): void {
    const f = this.open();
    for (const s of n.list) declaredNames(s, f.names);
    for (const s of n.list) this.walk(s);
    this.frames.pop();
  }

  func(n: Node): void {
    const f = this.open();
    if (!n.has(F.Arrow)) f.names.add("this");
    for (const p of n.list) declaredNames(p, f.names);
    for (const p of n.list) this.walk(p);
    this.walk(n.a);
    this.frames.pop();
  }

  walk(n: Node | null): void {
    if (n === null || n.kind >= K.TypeAlias) return;
    if (n.kind === K.Dot || n.kind === K.Index || (n.kind === K.Binary && (n.op === T.EqEqEq || n.op === T.NotEqEq))) this.out.looked.add(n.a!.str);
    switch (n.kind) {
      case K.Ident:
        this.out.whole.add(n.str);
        for (const l of this.loops) l.read.add(n.str);
        this.use(n.str);
        return;
      case K.Expr: {
        const e = n.a!;
        if (e.kind !== K.Assign || e.a!.kind !== K.Ident || (e.op !== T.PlusEq && e.op !== T.Assign)) break;
        for (const l of this.loops) (e.op === T.PlusEq ? l.appended : l.read).add(e.a!.str);
        this.out.whole.add(e.a!.str);
        this.use(e.a!.str);
        this.walk(e.b);
        return this.assign(e.a!, false);
      }
      case K.While:
      case K.DoWhile:
        return this.loop(n);
      case K.Decl:
      case K.Dot:
        if (n.a!.kind !== K.Ident || (n.kind === K.Dot && n.str !== "length")) break;
        if (n.kind === K.Decl) for (const l of this.loops) l.read.add(n.a!.str);
        this.use(n.a!.str);
        return this.walk(n.b);
      case K.Call: {
        if (LOOKING.includes(n.a!.str) && n.list.length > 0) this.out.looked.add(n.list[0].str);
        const method = n.a!, count = method.str === "shift" ? 0 : method.str === "push" ? 1 : -1;
        if (method.kind !== K.Dot || method.a!.kind !== K.Ident || n.list.length !== count || n.list.at(0)?.kind === K.Spread) break;
        if (count === 0) this.out.shifted.add(method.a!.str);
        for (const l of this.loops) l.read.add(method.a!.str);
        this.use(method.a!.str);
        return this.walk(n.list.at(0) ?? null);
      }
      case K.This:
      case K.Super:
        this.use("this");
        return;
      case K.Func: {
        const inner = this.cache.of(n);
        for (const name of inner.used) this.use(name);
        for (const name of inner.used) this.out.captured.add(name);
        for (const name of inner.used) this.out.whole.add(name);
        if (n.has(F.Arrow)) for (const name of inner.used) this.trust(inner, name);
        for (const name of inner.anyAssigned) this.out.anyAssigned.add(name);
        for (const name of inner.shared) this.out.shared.add(name);
        for (const name of inner.assigned) {
          this.out.shared.add(name);
          if (!this.isDeclared(name)) this.out.assigned.add(name);
        }
        return;
      }
      case K.Prop:
        if (n.has(F.Computed)) this.walk(n.a);
        this.walk(n.b);
        return;
      case K.Block:
        this.block(n);
        return;
      case K.Switch: {
        this.walk(n.a);
        const f = this.open();
        for (const c of n.list) for (const s of c.list) declaredNames(s, f.names);
        for (const c of n.list) this.walk(c);
        this.frames.pop();
        return;
      }
      case K.For:
      case K.ForIn:
      case K.ForOf: {
        const f = this.open();
        const init = n.a;
        if (init !== null && init.kind === K.Var) declaredNames(init, f.names);
        else if (init !== null && n.kind !== K.For) this.assign(init);
        if (n.has(F.Async)) this.out.suspends = true;
        this.loop(n);
        this.frames.pop();
        return;
      }
      case K.Try: {
        this.walk(n.a);
        const f = this.open();
        if (n.b !== null) declaredNames(n.b, f.names);
        this.walk(n.c);
        this.frames.pop();
        this.walk(n.d);
        return;
      }
      case K.Assign:
      case K.Update:
        this.children(n);
        return this.assign(n.a!);
      case K.Await:
      case K.Yield:
        this.out.suspends = true;
        break;
      default:
        break;
    }
    this.children(n);
  }

  children(n: Node): void {
    this.walk(n.a);
    this.walk(n.b);
    this.walk(n.c);
    this.walk(n.d);
    for (const e of n.list) this.walk(e);
  }
}

export class Names {
  readonly known = new Map<Node, FreeNames>();

  constructor(private readonly older: Names | null = null) {}

  /** `n` is a function, or a statement. */
  of(n: Node): FreeNames {
    let r = this.older?.known.get(n) ?? this.known.get(n);
    if (r === undefined) {
      r = new FreeNames();
      const w = new Walker(r, this);
      if (n.kind === K.Func) w.func(n);
      else w.walk(n);
      this.known.set(n, r);
      if (n.kind === K.Func) this.findHeir(n);
    }
    return r;
  }

  private findHeir(f: Node): void {
    const last = f.has(F.ExprBody) ? null : (f.a?.list.at(-1) ?? null), others = new Set<string>();
    let heir = last === null ? f.a : last.kind === K.Return ? last.a : null, goesOn = f.has(F.Async | F.Star);
    while (heir?.kind === K.As) heir = heir!.a;
    if (heir?.kind !== K.Func) return;
    const visit = (n: Node | null, isInside: boolean): void => {
      if (n === null || n === heir || n.kind >= K.TypeAlias) return;
      if (n.kind === K.Ident && isInside) others.add(n.str);
      goesOn ||= n.kind === K.Var && n.op === T.Using;
      for (const part of [n.a, n.b, n.c, n.d, ...n.list]) visit(part, isInside || (n !== f && n.kind === K.Func) || n.kind === K.Class);
    };
    visit(f, false);
    for (const name of goesOn ? [] : [...this.of(heir!).assigned]) if (!others.has(name)) this.of(heir!).alone.add(name);
  }
}
