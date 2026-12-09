"use dough";
import { F, K, Node, T } from "./ast.ts";
import { Module } from "./ir.ts";
import { copyOf, named, partsOf, pathOf, statement } from "./sugar.ts";

const LARGEST = 240, FARTHEST = 4;
export const HAS_CALLS = F.Star;
const APART = [K.Func, K.Class, K.FuncDecl, K.ClassDecl, K.For, K.ForOf, K.ForIn, K.While, K.DoWhile, K.Try, K.Await, K.Yield, K.Labeled, K.Break, K.Switch];
const COMPARING = [T.Lt, T.Le, T.Gt, T.Ge, T.EqEq, T.NotEq, T.EqEqEq, T.NotEqEq];
const TURNED = new Map<T, T>([[T.Lt, T.Gt], [T.Le, T.Ge], [T.Gt, T.Lt], [T.Ge, T.Le]]);

export function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function isBoolean(n: Node): boolean {
  return n.kind === K.Logical ? isBoolean(bare(n.a!)) && isBoolean(bare(n.b!)) : n.kind === K.Binary ? COMPARING.includes(n.op) : n.kind === K.Unary && n.op === T.Bang;
}

export function each(n: Node, visit: (part: Node) => void): void {
  if (n.kind >= K.TypeAlias) return;
  visit(n);
  for (const part of partsOf(n)) each(part, visit);
}

/** With the same parts */
export function twinOf(m: Module, n: Node): Node {
  const made = copyOf(n);
  if (n.targs.length > 0) made.more().targs.push(...n.targs);
  for (const all of [m.expected, m.direct]) if (all.has(n)) all.set(made, all.get(n)!);
  if (m.open.has(n)) m.open.set(made, m.open.get(n)!);
  return made;
}

/** So many times the counter and the limit, and a number */
class Sum {
  constructor(
    readonly counters: number,
    readonly limits: number,
    readonly more: number,
  ) {}
}

/** `for (let x = 0; x < limit; x++)`, of which the rounds from `low` to `limit - high` have nothing to do with the borders */
class Rounds {
  low: number = 0;
  high: number = 0;
  found = 0;
  /** The limit is added and taken away again. */
  needsInteger = false;

  constructor(
    private readonly m: Module,
    readonly counter: string,
    readonly limit: Node,
  ) {}

  private sumOf(written: Node): Sum | null {
    const n = bare(written);
    if (n.kind === K.Num) return Number.isInteger(n.num) && n.num <= FARTHEST ? new Sum(0, 0, n.num) : null;
    if (n.kind === K.Ident && n.str === this.counter) return new Sum(1, 0, 0);
    if (pathOf(n) === pathOf(this.limit)) return new Sum(0, 1, 0);
    const a = n.kind === K.Binary && (n.op === T.Plus || n.op === T.Minus) ? this.sumOf(n.a!) : null, b = a === null ? null : this.sumOf(n.b!), by = n.op === T.Plus ? 1 : -1;
    return b === null ? null : new Sum(a!.counters + by * b.counters, a!.limits + by * b.limits, a!.more + by * b.more);
  }

  /** From now on, `counter + more` is at least 0 and below the limit. */
  private inside(more: number): boolean {
    if (Math.abs(more) > FARTHEST) return false;
    this.low = Math.max(this.low, 0 - more);
    this.high = Math.max(this.high, more);
    this.found++;
    return true;
  }

  private shifted(more: number, at: Node): Node {
    return statement("(_0 " + (more < 0 ? "- " : "+ ") + Math.abs(more) + ");", [named(this.counter, at)], at).a!;
  }

  /** Null: it depends. */
  private compared(n: Node): boolean | null {
    const left = this.sumOf(n.a!), right = left === null ? null : this.sumOf(n.b!);
    if (right === null || left!.counters + right.counters !== 1 || left!.counters < 0 || right.counters < 0) return null;
    const mine = left!.counters === 1 ? left! : right, other = mine === right ? left! : right, op = mine === right ? (TURNED.get(n.op) ?? n.op) : n.op, than = other.more - mine.more;
    if (mine.limits !== 0 || (other.limits !== 0 && other.limits !== 1)) return null;
    const isAbove = other.limits === 0, isMet = isAbove ? op === T.Ge || op === T.Lt : op === T.Le || op === T.Gt;
    if (!this.inside(isAbove ? Math.min(0, (isMet ? 0 : -1) - than) : Math.max(0, (isMet ? -1 : 0) - than))) return null;
    this.needsInteger ||= !isAbove;
    return op === T.NotEq || op === T.NotEqEq || (isAbove ? op === T.Gt || op === T.Ge : op === T.Lt || op === T.Le);
  }

  private truthOf(written: Node): boolean | null {
    const n = bare(written);
    if (n.kind === K.Ident) return n.str === this.counter && this.inside(-1) ? true : null;
    if (n.kind === K.Unary && n.op === T.Bang) {
      const it = this.truthOf(n.a!);
      return it === null ? null : !it;
    }
    if (n.kind === K.Logical && n.op !== T.Nullish) {
      const first = this.truthOf(n.a!);
      return first === null ? null : first === (n.op === T.AndAnd) ? this.truthOf(n.b!) : first;
    }
    return n.kind === K.Binary && COMPARING.includes(n.op) ? this.compared(n) : null;
  }

  private valueOf(n: Node): Node | null {
    if (n.kind === K.Binary && n.op === T.Percent && pathOf(n.b) === pathOf(this.limit)) {
      const it = this.sumOf(n.a!);
      if (it === null || it.counters !== 1 || (it.limits !== 0 && it.limits !== 1) || !this.inside(it.more)) return null;
      return (this.needsInteger = true), this.shifted(it.more, n);
    }
    const isMost = n.kind === K.Call && pathOf(n.a) === "Math.max", sums = (isMost || (n.kind === K.Call && pathOf(n.a) === "Math.min")) && n.list.length === 2 ? n.list.map(e => this.sumOf(e)) : [];
    const mine = sums.find(it => it?.counters === 1 && it.limits === 0) ?? null, other = sums.find(it => it?.counters === 0 && it.limits === (isMost ? 0 : 1) && it.more === (isMost ? 0 : -1)) ?? null;
    if (mine === null || other === null || (isMost ? mine.more >= 0 : mine.more <= 0) || !this.inside(mine.more)) return null;
    this.needsInteger ||= !isMost;
    return this.shifted(mine.more, n);
  }

  /** `isTest`: it only matters whether it holds. */
  copy(n: Node, isTest: boolean = false): Node {
    if (n.kind >= K.TypeAlias) return n;
    const way = n.kind === K.If || n.kind === K.Cond ? this.truthOf(n.a!) : null;
    if (way !== null) return (way ? n.b : n.c) === null ? statement(";", [], n) : this.copy(way ? n.b! : n.c!, isTest);
    if (isTest && n.kind === K.Logical && n.op !== T.Nullish) {
      if (this.truthOf(n.a!) === (n.op === T.AndAnd)) return this.copy(n.b!, true);
      if (this.truthOf(n.b!) === (n.op === T.AndAnd)) return this.copy(n.a!, true);
    }
    const truth = isBoolean(n) ? this.truthOf(n) : null, value = truth === null ? this.valueOf(n) : statement("(" + truth + ");", [], n).a;
    if (value !== null) return value;
    const made = twinOf(this.m, n), part = (it: Node | null, tests: boolean): Node | null => (it === null ? null : this.copy(it, tests)), goesOn = isTest && n.kind === K.Logical;
    made.a = part(n.a, goesOn || n.kind === K.If || n.kind === K.Cond);
    made.b = part(n.b, goesOn);
    made.c = part(n.c, false);
    made.d = part(n.d, false);
    for (let i = 0; i < made.list.length; i++) made.list[i] = this.copy(made.list[i]);
    return made;
  }
}

export function changesIn(n: Node): Set<string> {
  const all = new Set<string>();
  const change = (target: Node): void => {
    const it = bare(target);
    if (it.kind === K.Ident || it.kind === K.Dot) all.add((it.kind === K.Dot ? "." : "") + it.str);
    else if (it.kind !== K.Index) partsOf(it).forEach(change);
  };
  each(n, part => {
    if (part.kind === K.Assign || part.kind === K.Update || ((part.kind === K.ForOf || part.kind === K.ForIn) && part.a!.kind !== K.Var) || (part.kind === K.Unary && part.op === T.Delete)) change(part.a!);
    if ((part.kind === K.Member || part.kind === K.Prop) && part.has(F.Getter)) all.add("get " + part.a!.str);
  });
  return all;
}

function split(m: Module, loop: Node, anywhere: Set<string>): void {
  const head = loop.a, test = loop.b, step = loop.c?.kind === K.Expr ? loop.c!.a : loop.c, body = loop.d!;
  if (head?.kind !== K.Var || head!.op !== T.Let || test?.kind !== K.Binary || test!.op !== T.Lt || test!.a!.kind !== K.Ident || step === null) return;
  const counter = test!.a!.str, start = head!.list.find(d => d.a!.str === counter)?.b ?? null, limit = bare(test!.b!), path = pathOf(limit).split(".");
  const steps = step!.kind === K.Seq ? step!.list.slice() : [step!], own = steps.filter(e => e.a?.str === counter);
  if (start?.kind !== K.Num || !Number.isInteger(start!.num) || path[0] === "" || own.length !== 1 || own[0].kind !== K.Update || own[0].op !== T.Inc || own[0].a!.kind !== K.Ident) return;
  let size = 0, indexes = 0, isPlain = true, calls = false;
  for (const whole of [body, ...steps, ...head!.list.map(d => d.b ?? d.a!)]) {
    each(whole, n => {
      size += n.kind === K.Str || n.kind === K.Template ? LARGEST : 1;
      if (n.kind === K.Index) indexes++;
      isPlain &&= !APART.includes(n.kind) && (n.kind !== K.Var || n.op !== T.Var) && (n.kind !== K.Decl || (n.a!.kind === K.Ident && ![counter, path[0], "Math"].includes(n.a!.str)));
      calls ||= n.kind === K.New || n.kind === K.Tagged || (n.kind === K.Call && n.a!.a?.str !== "Math");
    });
  }
  const changed = changesIn(body);
  for (const e of steps) if (e !== own[0]) for (const name of changesIn(e)) changed.add(name);
  const lasts = (name: string, i: int): boolean => (i === 0 ? !changed.has(name) && (!calls || !anywhere.has(name)) : !calls && !changed.has("." + name) && !anywhere.has("get " + name));
  if (!isPlain || size > LARGEST || indexes < 2 || changed.has(counter) || anywhere.has("Math") || !path.every(lasts)) return;
  const rounds = new Rounds(m, counter, limit), inner = rounds.copy(body);
  if (rounds.found === 0 || (rounds.low <= start!.num && rounds.high === 0)) return;
  const x = (): Node => named(counter, test!), plain = new Rounds(m, "", named("", loop)), end = (): Node => plain.copy(limit), below = "_1 < _2" + (rounds.high > 0 ? " - " + rounds.high : "");
  const quick = statement("for (; " + below + "; _3) _0;", [inner, x(), end(), plain.copy(step!)], loop);
  const enters = statement("if (_1 >= " + rounds.low + (rounds.needsInteger ? " && (_2 | 0) === _3" : "") + ") { _0; if (!(_4 < _5)) _6; }", [quick, x(), end(), end(), x(), end(), new Node(K.Break, test!.pos)], test!);
  enters.d = end();
  if (calls) enters.flags |= HAS_CALLS;
  loop.d = statement("{ _0; _1; }", [enters, body], body);
}

/** A loop that treats its first or last rounds apart runs the others in a loop of their own, in an `if` that has the limit for `d`. See `keepsLimit`. */
export function splitAtBorders(m: Module, program: Node): void {
  const loops: Node[] = [];
  each(program, n => void (n.kind === K.For && loops.push(n)));
  const anywhere = changesIn(program);
  for (const loop of loops) split(m, loop, anywhere);
}
