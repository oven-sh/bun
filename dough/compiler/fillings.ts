"use dough";
import { F, K, Node, T } from "./ast.ts";
import { bare, changesIn, each, twinOf } from "./borders.ts";
import { Module } from "./ir.ts";
import { spell } from "./strays.ts";
import { named, partsOf, statement } from "./sugar.ts";

/** Of `new Array(n)`: nobody gets to see a hole, */
export const IS_FILLED = F.Setter;
/** provided that `n` is no less at the call of this. */
export const IS_COUNTED_AGAIN = F.Declare, COUNT_AGAIN = "%$$wasFilled";
const LOOPS = [K.For, K.ForOf, K.ForIn, K.While, K.DoWhile];

function mentions(n: Node, name: string): boolean {
  let does = false;
  each(n, part => void (does ||= (part.kind === K.Ident || part.kind === K.ExportSpec) && part.str === name));
  return does;
}

/** `for (let at = ...; ...; at++) { ... list[at] = ... }` */
class Filling {
  isSpoiled = false;
  private isStored = false;

  constructor(
    private readonly list: string,
    private readonly at: string,
    private readonly step: number,
    private readonly first: number,
  ) {}

  private isDone(index: Node): boolean {
    if (index.kind === K.Num) return index.num < this.first;
    if (index.kind === K.Ident) return index.str === this.at && this.isStored;
    return index.kind === K.Binary && index.op === (this.step > 0 ? T.Minus : T.Plus) && spell(index.a!) === this.at && index.b!.kind === K.Num && index.b!.num >= 1;
  }

  look(n: Node | null, isSure: boolean): void {
    if (n === null || n.kind >= K.TypeAlias) return;
    const isOfList = (e: Node): boolean => e.a?.kind === K.Ident && e.a!.str === this.list;
    if (n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Index && isOfList(n.a!) && spell(n.a!.b!) === this.at) {
      this.look(n.b, isSure);
      this.isStored ||= isSure;
    } else if (n.kind === K.Index && isOfList(n)) this.isSpoiled ||= !this.isDone(bare(n.b!));
    else if (n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete)) {
      this.isSpoiled ||= n.a!.kind === K.Index ? n.op === T.Delete && isOfList(n.a!) : n.a!.kind === K.Dot ? isOfList(n.a!) : mentions(n.a!, this.at) || mentions(n.a!, this.list);
      this.look(n.a, isSure), this.look(n.b, isSure && n.op < T.AndAndEq);
    } else if (n.kind === K.Ident) this.isSpoiled ||= n.str === this.list;
    else if (n.kind === K.Decl || n.kind === K.Param || n.kind === K.ForOf || n.kind === K.ForIn) {
      this.isSpoiled ||= n.a !== null && (mentions(n.a, this.at) || mentions(n.a, this.list));
      for (const part of partsOf(n)) this.look(part, isSure && n.kind === K.Decl && part === n.b);
    } else if (n.kind === K.Func || n.kind === K.Class) {
      this.isSpoiled ||= mentions(n, this.list) || n.str === this.at;
      for (const part of partsOf(n)) this.look(part, false);
    } else if (!(n.kind === K.Dot && n.str === "length" && isOfList(n))) {
      for (const part of partsOf(n)) this.look(part, isSure && (n.kind === K.Logical || n.kind === K.Cond ? part === n.a : [K.Expr, K.Var, K.Binary, K.Seq, K.As, K.NonNull, K.Unary].includes(n.kind)));
    }
  }

  /** `within`: 1 in a switch, 2 in a loop */
  private go(s: Node | null, isSure: boolean, within: int): void {
    if (s === null) return;
    if (s.kind === K.Block) for (const part of s.list) this.go(part, isSure, within);
    else if (s.kind === K.Break) this.isSpoiled ||= within === 0 || s.str !== "";
    else if (s.kind === K.Continue) this.isSpoiled ||= s.str !== "" || (within < 2 && !this.isStored);
    else if (s.kind === K.If) {
      this.look(s.a, isSure);
      const before = this.isStored;
      this.go(s.b, isSure, within);
      const first = this.isStored;
      this.isStored = before;
      this.go(s.c, isSure, within);
      this.isStored &&= first;
    } else if (s.kind === K.Expr || s.kind === K.Var || s.kind === K.Return || s.kind === K.Throw) this.look(s, isSure);
    else if (LOOPS.includes(s.kind) || s.kind === K.Switch || s.kind === K.Case) {
      const inside = LOOPS.includes(s.kind) ? 2 : Math.max(within, 1);
      this.isSpoiled ||= (s.kind === K.ForOf || s.kind === K.ForIn) && mentions(s.a!, this.at);
      for (const part of partsOf(s)) part.kind > K.Decl || part.kind === K.Block || part.kind === K.Expr ? this.go(part, false, inside) : this.look(part, false);
    } else this.isSpoiled ||= s.kind !== K.Empty;
    if (s.kind === K.Continue || s.kind === K.Return || s.kind === K.Throw) this.isStored ||= isSure;
  }

  fills(body: Node): boolean {
    this.go(body, true, 0);
    return this.isStored && !this.isSpoiled;
  }
}

/** As far as the text tells */
function mayChange(count: Node, all: Node[]): boolean {
  let may = false;
  for (const s of all) {
    const changed = changesIn(s);
    each(count, n => void (may ||= changed.has((n.kind === K.Dot ? "." : "") + n.str)));
    each(s, call => void (call.kind === K.Call && each(count, n => void (may ||= n.kind === K.Dot && [call.a!.a, ...call.list].some(e => e !== null && spell(e) === spell(n.a!))))));
  }
  return may;
}

function lookAt(m: Module, all: Node[], d: Node, from: int): void {
  const made = bare(d.b!), name = d.a!.str, count = spell(made.list[0]), begun = new Set<number>();
  let next = from + 1;
  for (; next < all.length; next++) {
    const set = all[next].kind === K.Expr && all[next].a!.kind === K.Assign && all[next].a!.op === T.Assign ? all[next].a! : null;
    if (set?.a!.kind === K.Index && spell(set!.a!.a!) === name && set!.a!.b!.kind === K.Num && !mentions(set!.b!, name)) begun.add(set!.a!.b!.num);
    else if (mentions(all[next], name)) break;
  }
  const loop = all.at(next), step = loop?.kind === K.For && loop!.c?.kind === K.Update ? loop!.c : null, test = loop?.b ?? null;
  if (step === null || test?.kind !== K.Binary || loop!.a?.kind !== K.Var || loop!.a!.op !== T.Let || all.some((s, i) => (i < from || s.kind === K.FuncDecl || s.kind > K.With) && mentions(s, name))) return;
  const at = spell(step.a!), start = loop!.a!.list.find(each => each.a!.kind === K.Ident && each.a!.str === at)?.b ?? null, limit = spell(test!.b!), own = name + ".length";
  if (start === null || spell(test!.a!) !== at || loop!.a!.list.length > 1 || mentions(made, at) || all[from].list.some(other => other !== d && mentions(other, name))) return;
  const isUp = step.op === T.Inc, first = isUp && start.kind === K.Num && Number.isInteger(start.num) ? start.num : 0, more = (e: string, op: T): string => "(" + e + " " + op + " 1)";
  for (let i = 0; i < first; i++) if (!begun.has(i)) return;
  if (begun.size > first) return;
  const isOwn = isUp ? test!.op === T.Lt && limit === own : spell(start) === more(own, T.Minus);
  const isSame = !count.includes("?") && (isUp ? (test!.op === T.Lt ? limit : more(limit, T.Plus)) === count : spell(start) === more(count, T.Minus) || more(spell(start), T.Plus) === count);
  if (!(isOwn || isSame) || (isUp ? spell(start) !== String(first) || (test!.op !== T.Lt && test!.op !== T.Le) : test!.op !== T.Ge || limit !== "0")) return;
  if (!isOwn && mayChange(made.list[0], all.slice(from + 1, next + 1))) return;
  if (!new Filling(name, at, isUp ? 1 : -1, first).fills(loop!.d!)) return;
  made.flags |= isOwn ? IS_FILLED : IS_FILLED | IS_COUNTED_AGAIN;
  const again = (n: Node): Node => {
    const copy = twinOf(m, n);
    if (n.a !== null) copy.a = again(n.a);
    if (n.b !== null) copy.b = again(n.b);
    return copy;
  };
  if (!isOwn) all.splice(isUp ? next + 1 : next, 0, statement("_0(_1, _2, " + first + ")", [named(COUNT_AGAIN, loop!), named(name, loop!), again(made.list[0])], loop!));
}

export function findFillings(m: Module, program: Node): void {
  let isOwn = false;
  each(program, n => void (isOwn ||= (n.kind === K.Decl || n.kind === K.Param || n.kind === K.Class || n.kind === K.Func) && (n.str === "Array" || (n.a?.kind === K.Ident && n.a!.str === "Array"))));
  each(program, n => {
    for (let i = 0; !isOwn && (n.kind === K.Block || n.kind === K.Program) && i < n.list.length; i++) {
      for (const d of n.list[i].kind === K.Var && n.list[i].op !== T.Var ? n.list[i].list : []) {
        const made = d.b === null ? null : bare(d.b);
        if (d.a!.kind === K.Ident && made?.kind === K.New && spell(made!.a!) === "Array" && made!.list.length === 1 && made!.list[0].kind !== K.Spread) lookAt(m, n.list, d, i);
      }
    }
  });
}
