"use dough";
import { K, Node, T } from "./ast.ts";
import { MAY_MISS } from "./marks.ts";
import { GOES_BEYOND, LOOKS_INSIDE, MAY_STRAY, spell } from "./strays.ts";
import { partsOf } from "./sugar.ts";

const LARGEST = 220, LONGEST = 500, MOST = 24, FEW = 4;
const RESIZE = ["push", "pop", "shift", "unshift", "splice"];

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function leaves(n: Node): boolean {
  return n.kind === K.Break || n.kind === K.Continue || n.kind === K.Return || n.kind === K.Throw || partsOf(n).some(leaves);
}

function isShifted(n: Node): boolean {
  return (n.kind === K.Binary && (n.op === T.Plus || n.op === T.Minus) && n.b!.kind === K.Num) || partsOf(n).some(isShifted);
}

export function isMasked(n: Node): boolean {
  return n.kind === K.Binary && n.op === T.Amp && n.b!.kind === K.Num && n.b!.num >= 0 && n.b!.num <= 0x7fffffff;
}

/** The names of what a loop looks into and does not assign to. None if it cannot be written twice. */
export function lookedInto(loop: Node): Node[] {
  const found = new Map<string, Node>(), changed = new Set<string>();
  let size = 0;
  const change = (n: Node): void => void (n.kind === K.Ident ? changed.add(n.str) : n.kind !== K.Dot && n.kind !== K.Index && partsOf(n).forEach(change));
  const visit = (n: Node): void => {
    if (n.kind >= K.TypeAlias) return;
    size += [K.Func, K.Class, K.FuncDecl, K.Try, K.Await, K.Yield, K.Labeled].includes(n.kind) ? LONGEST : 1;
    if ([K.Assign, K.Update, K.Decl, K.ForIn, K.ForOf].includes(n.kind)) change(n.a!);
    const isReckoned = (n.kind === K.Binary && n.op >= T.Plus && n.op <= T.Ge) || (n.kind === K.Assign && n.op !== T.Assign);
    for (const e of n.kind === K.Index || isReckoned ? [n.a!, n.b!] : n.kind === K.Dot && n.str === "charCodeAt" ? [n.a!] : []) if (e.kind === K.Ident && !found.has(e.str)) found.set(e.str, e);
    partsOf(n).forEach(visit);
  };
  visit(loop);
  return size > LONGEST ? [] : [...found.values()].filter(n => !changed.has(n.str));
}

/** The names of the numbers of which indexes are made, and `*` if some are multiplied */
export function leadToIndexes(loop: Node): Set<string> {
  const all = new Set<string>();
  const add = (written: Node): void => {
    const n = bare(written);
    if (n.kind === K.Ident) all.add(n.str);
    else if (n.kind === K.Update) add(n.a!);
    else if (n.kind === K.Cond) add(n.b!), add(n.c!);
    else if (n.kind === K.Binary && [T.Plus, T.Minus, T.Star, T.Percent].includes(n.op)) add(n.a!), add(n.b!), n.op === T.Star && n.a!.kind !== K.Num && n.b!.kind !== K.Num && all.add("*");
  };
  const visit = (n: Node): void => {
    if (n.kind >= K.TypeAlias) return;
    if (n.kind === K.Index) add(n.b!);
    if ((n.kind === K.Decl || n.kind === K.Assign) && n.b !== null && n.a!.kind === K.Ident && all.has(n.a!.str)) add(n.b);
    if (n.kind === K.For && n.b?.kind === K.Binary && all.has(n.b!.a!.str)) add(n.b!.b!);
    partsOf(n).forEach(visit);
  };
  for (let size = -1; size < all.size; ) {
    size = all.size;
    visit(loop);
  }
  return all;
}

/** What does not change, the counter, and a number */
export class Beyond {
  constructor(
    readonly fixed: Node | null,
    readonly more: number,
    readonly isTakenOff: boolean = false,
  ) {}
}

/** A loop that counts, and the indexes in it that are inside all along if they are in the first round and in the last. */
export class Ends {
  readonly steps = new Map<string, number>();
  readonly constants = new Map<string, Node>();
  readonly indexes: Node[] = [];
  /** They are no reason for a test. */
  readonly others: Node[] = [];
  test: Node | null = null;
  private readonly changed = new Set<string>();
  private size = 0;
  private isPlain = true;
  private calls = false;

  constructor(loop: Node) {
    if (loop.kind !== K.For || loop.b === null || loop.c === null) return;
    this.survey(loop.b);
    this.survey(loop.d!);
    for (const e of loop.c.kind === K.Seq ? loop.c.list.slice() : [loop.c]) {
      const step = e.kind === K.Update ? (e.op === T.Inc ? 1 : -1) : e.kind === K.Assign && e.b!.kind === K.Num && Number.isInteger(e.b!.num) ? (e.op === T.PlusEq ? e.b!.num : e.op === T.MinusEq ? 0 - e.b!.num : 0) : 0;
      if (step === 0 || Math.abs(step) > 1024 || e.a!.kind !== K.Ident || this.changed.has(e.a!.str) || this.steps.has(e.a!.str)) return;
      this.steps.set(e.a!.str, step);
    }
    let test: Node = loop.b;
    while (test.kind === K.Logical && test.op === T.AndAnd) test = test.a!;
    const step = test.kind === K.Binary && test.a!.kind === K.Ident ? (this.steps.get(test.a!.str) ?? 0) : 0;
    if (!this.isPlain || this.size > LARGEST || !(step > 0 ? test.op === T.Lt || test.op === T.Le : step < 0 && (test.op === T.Gt || test.op === T.Ge)) || !this.isFixed(test.b!) || (test.b!.kind === K.Num && test.b!.num <= FEW && step > 0)) return;
    this.gather(loop.d!, true);
    if (step > 0 && !this.calls) this.indexes.push(...this.reached.filter(n => this.beyond(n.b!, test.a!.str)?.fixed != null));
    if (this.indexes.length > 0 && this.indexes.length <= MOST) this.test = test;
  }

  private readonly reached: Node[] = [];

  beyond(written: Node, counter: string): Beyond | null {
    const n = bare(written);
    if (n.kind === K.Ident) return n.str === counter ? new Beyond(null, 0) : this.constants.has(n.str) ? this.beyond(this.constants.get(n.str)!, counter) : null;
    const less = n.kind === K.Binary && n.op === T.Minus && n.b!.kind !== K.Num && this.isFixed(n.b!) ? this.beyond(n.a!, counter) : null;
    if (less !== null) return less.fixed === null ? new Beyond(n.b, less.more, true) : null;
    if (n.kind !== K.Binary || (n.op !== T.Plus && (n.op !== T.Minus || n.b!.kind !== K.Num))) return null;
    const isFirst = n.b!.kind === K.Num || this.isFixed(n.b!), rest = isFirst || this.isFixed(n.a!) ? this.beyond(isFirst ? n.a! : n.b!, counter) : null;
    if (rest === null || n.b!.kind === K.Num) return rest === null || !Number.isInteger(n.b!.num) ? null : new Beyond(rest.fixed, rest.more + (n.op === T.Plus ? n.b!.num : 0 - n.b!.num), rest.isTakenOff);
    return rest.fixed === null ? new Beyond(isFirst ? n.b : n.a, rest.more) : null;
  }

  private survey(n: Node): void {
    this.size++;
    if (n.kind >= K.TypeAlias) return;
    this.isPlain &&= ![K.Func, K.Class, K.FuncDecl, K.For, K.ForOf, K.ForIn, K.While, K.DoWhile, K.Try, K.Await, K.Yield, K.Labeled].includes(n.kind);
    if (n.kind === K.Assign || n.kind === K.Update) this.change(n.a!);
    if (n.kind === K.Decl) this.change(n.a!);
    if (n.kind === K.Call && n.a!.kind === K.Dot && RESIZE.includes(n.a!.str)) this.changed.add(spell(n.a!.a!));
    this.calls ||= (n.kind === K.Call && n.a!.a?.str !== "Math") || n.kind === K.New;
    for (const part of partsOf(n)) this.survey(part);
  }

  private change(target: Node): void {
    const n = bare(target);
    if (n.kind === K.Ident) this.changed.add(n.str);
    else if (n.kind === K.Dot) this.changed.add(n.str === "length" ? spell(n.a!) : "." + n.str);
    else if (n.kind === K.Index) this.changed.add(spell(n.a!) + "[");
    else for (const part of partsOf(n)) this.change(part);
  }

  private isFixed(written: Node): boolean {
    const n = bare(written);
    if (n.kind === K.Num) return Number.isInteger(n.num);
    if (n.kind === K.This) return true;
    if (n.kind === K.Ident) return this.constants.has(n.str) ? this.isFixed(this.constants.get(n.str)!) : !this.changed.has(n.str) && !this.steps.has(n.str);
    if (n.kind === K.Dot) return !this.changed.has("." + n.str) && !this.changed.has(spell(n)) && this.isOutside(n.a!);
    return n.kind === K.Binary && (n.op === T.Plus || n.op === T.Minus || n.op === T.Star || (n.op === T.Shr && n.b!.kind === K.Num)) && this.isFixed(n.a!) && this.isFixed(n.b!);
  }

  /** An object that is there before the loop */
  private isOutside(n: Node): boolean {
    if (n.kind === K.Index) return !this.changed.has(spell(n.a!) + "[") && this.isOutside(n.a!) && (n.b!.kind === K.Num || n.b!.kind === K.Ident) && this.isOutside(n.b!);
    return n.kind === K.Ident ? !this.changed.has(n.str) && !this.steps.has(n.str) : n.kind !== K.Binary && n.kind !== K.As && n.kind !== K.NonNull && this.isFixed(n);
  }

  private goesOneWay(written: Node): boolean {
    const n = bare(written);
    if (this.isFixed(n) || (n.kind === K.Ident && (this.steps.has(n.str) || this.constants.has(n.str)))) return true;
    if (n.kind !== K.Binary) return false;
    if (isMasked(n)) return true;
    if (n.op === T.Star) return this.isFixed(n.a!) ? this.goesOneWay(n.b!) : this.isFixed(n.b!) && this.goesOneWay(n.a!);
    return n.op === T.Shr ? n.b!.kind === K.Num && this.goesOneWay(n.a!) : (n.op === T.Plus || n.op === T.Minus) && this.goesOneWay(n.a!) && this.goesOneWay(n.b!);
  }

  private gather(n: Node, isReached: boolean): void {
    if (n.kind >= K.TypeAlias) return;
    if (n.kind === K.Var && n.op === T.Const) for (const d of n.list) if (d.a!.kind === K.Ident && d.b !== null && !this.constants.has(d.a!.str) && this.goesOneWay(d.b)) this.constants.set(d.a!.str, d.b);
    const isWanted = n.kind === K.Index && n.has(MAY_STRAY) && !n.has(MAY_MISS | GOES_BEYOND) && (n.has(LOOKS_INSIDE) || !this.calls) && (isReached || !isShifted(n.b!));
    if (n.kind === K.Index && this.isOutside(n.a!) && this.goesOneWay(n.b!)) (isWanted ? this.indexes : this.others).push(n), isReached && !isWanted && !n.has(MAY_MISS | GOES_BEYOND) && this.reached.push(n);
    let still = isReached;
    for (const part of partsOf(n)) {
      this.gather(part, still && !((n.kind === K.If || n.kind === K.Cond || n.kind === K.Logical || n.kind === K.Switch) && part !== n.a));
      still &&= n.kind !== K.Block || !leaves(part);
    }
  }
}
