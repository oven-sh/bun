"use dough";
// Lists that begin empty and grow only by stores at places that nothing counts
import { F, K, Node, T } from "./ast.ts";

/** As in marks.ts */
const MAY_GROW = F.Star, MAY_SKIP = F.Readonly;
const LOOK = ["console", "JSON", "Promise", "Object", "Array"], COPY = ["structuredClone", "String", "Set", "Map"];

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function partsOf(n: Node): Node[] {
  const all: Node[] = [];
  for (const part of [n.a, n.b, n.c, n.d]) if (part !== null && (part.kind < K.TypeAlias || part.kind === K.Namespace)) all.push(part);
  return [...all, ...n.list.filter(part => part.kind < K.TypeAlias || part.kind === K.Namespace)];
}

function isEmpty(n: Node | null): boolean {
  return n !== null && bare(n).kind === K.Array && bare(n).list.length === 0;
}

function hasEmptyRows(n: Node): boolean {
  if (n.kind === K.Array || n.kind === K.Object) return n.list.length > 0 && n.list.every(e => isEmpty(n.kind === K.Array ? e : e.b));
  if (n.kind === K.New) return n.a!.str === "Map" && n.list.length === 1 && n.list[0].list.length > 0 && n.list[0].list.every(e => isEmpty(e.list.at(1) ?? null));
  return n.kind === K.Call && ["from", "map"].includes(n.a!.str) && n.list.at(-1)?.kind === K.Func && n.list.at(-1)!.has(F.ExprBody) && isEmpty(n.list.at(-1)!.a);
}

function mayGetRows(n: Node): boolean {
  return (n.kind === K.Array || n.kind === K.Object || (n.kind === K.New && n.a!.str === "Map")) && n.list.length === 0;
}

/** What is counted up, and what down */
class Steps {
  readonly up = new Set<string>();
  readonly down = new Set<string>();
  private readonly first = new Map<string, number>();

  look(e: Node): void {
    if (e.kind === K.Decl || e.kind === K.Param || (e.kind === K.Assign && e.op === T.Assign)) this.first.set(e.a!.str, Math.min(this.first.get(e.a!.str) ?? Infinity, e.b?.kind === K.Num ? e.b!.num : 0));
    if ((e.kind === K.Update || (e.kind === K.Assign && (e.op === T.PlusEq || e.op === T.MinusEq))) && e.a!.str !== "") (e.op === T.Inc || e.op === T.PlusEq ? this.up : this.down).add(e.a!.str);
    if (e.kind === K.Dot && e.str === "length") this.up.add("length");
    for (const f of e.kind === K.Call ? e.list : []) for (const p of f.kind === K.Func ? f.list.slice(1) : []) this.up.add(p.a!.str);
    if (e.kind === K.ForOf && e.a!.kind === K.Var && e.a!.list[0].a!.kind === K.ArrayPat && e.b!.kind === K.Call && e.b!.a!.str === "entries") this.up.add((e.a!.list[0].a!.list.at(0)?.a ?? e.a!.list[0].a!.list.at(0))?.str ?? "");
    for (const part of partsOf(e)) this.look(part);
  }

  private counts(e: Node): boolean {
    return e.kind === K.Binary ? (e.op === T.Minus ? e.b!.kind === K.Num && this.counts(e.a!) : this.counts(e.a!) || this.counts(e.b!)) : e.kind === K.Num || (e.kind === K.Update ? e.op === T.Inc : this.up.has(e.str) && !this.down.has(e.str) && (e.kind === K.Ident || e.kind === K.Dot));
  }

  private isIn(e: Node): boolean {
    return this.up.has(e.str) || partsOf(e).some(part => this.isIn(part));
  }

  beginsAt(e: Node): number {
    if (e.kind === K.Update) return this.beginsAt(e.a!) + (e.has(F.Prefix) ? 1 : 0);
    return e.kind === K.Ident ? (this.first.get(e.str) ?? 0) : e.kind === K.Binary && e.b!.kind === K.Num && (e.op === T.Plus || e.op === T.Minus) ? this.beginsAt(e.a!) + (e.op === T.Plus ? e.b!.num : 0 - e.b!.num) : 0;
  }

  mayBeSkipped(index: Node): boolean {
    return !this.counts(bare(index)) || (index.kind === K.Binary && !this.isIn(index));
  }
}

class Found {
  constructor(
    readonly n: Node,
    readonly block: Node,
    readonly fn: Node,
    readonly outermost: Node,
  ) {}
}

/** The names of a list, or of its rows */
class Names {
  readonly fields = new Set<string>();
  readonly variables = new Map<string, Node[]>();
  size = 0;

  add(name: string, within: Node | null): void {
    const known = this.variables.get(name) ?? [];
    if (within === null ? this.fields.has(name) : known.includes(within)) return;
    if (within === null) this.fields.add(name);
    else this.variables.set(name, [...known, within]);
    this.size++;
  }

  has(e: Node): boolean {
    return e.kind === K.Dot ? this.fields.has(e.str) : e.kind === K.Ident && this.variables.get(e.str)?.some(within => within.kind === K.Program || (within.pos <= e.pos && e.pos < within.end)) === true;
  }
}

export class Scattering {
  private readonly all: Found[] = [];
  /** Null if several have the name */
  private readonly functions = new Map<string, Node | null>();
  private readonly steps = new Map<Node, Steps>();

  constructor(private readonly program: Node) {}

  run(): void {
    for (const s of this.program.list) this.collect(s, this.program, this.program, s);
    if (!this.all.some(({ n }) => n.kind === K.Assign && (n.a!.kind === K.Index || n.a!.str === "length"))) return;
    const done = new Set<string>();
    for (const found of this.all.slice()) {
      const n = found.n, isSet = n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Dot, isField = isSet || n.kind === K.Member || n.kind === K.Prop || n.has(F.ParamProp);
      if (n.b === null || !(isSet || ((isField || n.kind === K.Decl || n.kind === K.Param) && n.a!.kind === K.Ident)) || (isField && done.has(n.a!.str))) continue;
      const value = bare(n.b!), isList = isEmpty(value), hasRows = hasEmptyRows(value);
      if (n.kind === K.Decl && value.kind === K.Array && !isList && value.list.every(e => e.kind !== K.Spread)) this.outgrow(found, value.list.length);
      if (isList) this.follow(found, isField, 0, true);
      if (hasRows || mayGetRows(value)) this.follow(found, isField, 1, hasRows);
      if (isField && (isList || hasRows)) done.add(n.a!.str);
    }
  }

  private collect(n: Node, block: Node, fn: Node, outermost: Node): void {
    const isNamed = (n.kind === K.Decl || n.kind === K.Member || n.kind === K.Prop) && n.b?.kind === K.Func, f = isNamed ? n.b : n.kind === K.FuncDecl ? n.a : null;
    if (f !== null) this.functions.set(isNamed ? n.a!.str : f.str, this.functions.has(isNamed ? n.a!.str : f.str) ? null : f);
    if ([K.Decl, K.Member, K.Param, K.Assign, K.Call, K.New, K.ForOf].includes(n.kind) || (n.kind === K.Prop && !n.has(F.Computed))) this.all.push(new Found(n, block, fn, outermost));
    for (const e of (n.kind === K.ArrayPat ? n.list.slice() : n.kind === K.ObjectPat ? n.list.map(each => each.b ?? each) : []).filter(each => each.kind === K.Index)) {
      const store = new Node(K.Assign, e.pos);
      store.a = store.b = e;
      this.all.push(new Found(store, block, fn, outermost));
    }
    for (const part of partsOf(n)) this.collect(part, n.kind === K.Block ? n : block, n.kind === K.Func ? n : fn, part.kind === K.Member && fn === this.program ? part : outermost);
  }

  /** What is written out has `length` items. */
  private outgrow(first: Found, length: int): void {
    const names = new Names();
    names.add(first.n.a!.str, first.block);
    const isIt = (e: Node | null): boolean => e !== null && names.has(bare(e));
    if (this.all.some(({ n }) => n.kind === K.Call && (n.list.some(isIt) ? !LOOK.includes(n.a!.a?.str ?? "") : isIt(n.a!.a) && ["push", "unshift", "splice"].includes(n.a!.str) && n.pos < first.block.end && this.all.some(other => other.n.kind === K.Assign && isIt(other.n.a!.a) && other.n.pos > n.pos)))) return;
    for (const { n } of this.all) {
      const at = n.kind !== K.Assign || !isIt(n.a!.a) ? null : n.a!.kind === K.Index ? n.a!.b : n.a!.str === "length" ? n.b : null;
      if (at?.kind === K.Num && at!.num > length) n.a!.flags |= n.a!.kind === K.Index ? MAY_GROW | MAY_SKIP : MAY_SKIP;
    }
  }

  private stepsIn(n: Node): Steps {
    if (!this.steps.has(n)) this.steps.set(n, new Steps()), this.steps.get(n)!.look(n);
    return this.steps.get(n)!;
  }

  private follow(first: Found, isField: boolean, depth: int, hasRows: boolean): void {
    const names = [new Names(), new Names()], around = first.block;
    const isAt = (written: Node | null, level: int): boolean => {
      const e = written === null ? null : bare(written);
      if (e === null || names[level].has(e)) return e !== null;
      if (e.kind === K.Logical || e.kind === K.Assign) return isAt(e.a, level);
      return level === 1 && (e.kind === K.Index ? isAt(e.a, 0) : e.kind === K.Call && e.a!.kind === K.Dot && (e.a!.str === "get" || e.a!.str === "at") && isAt(e.a!.a, 0));
    };
    names[0].add(first.n.a!.str, isField ? null : first.n.kind === K.Param ? first.fn : around);
    for (let before = -1; before < names[0].size + names[1].size; ) {
      before = names[0].size + names[1].size;
      for (const { n, block, fn } of this.all) {
        for (let level = 0; level <= depth; level++) {
          const f = n.kind === K.Call ? (this.functions.get(n.a!.str) ?? null) : null, into = names[level];
          if (n.kind === K.Decl && n.a!.kind === K.Ident && isAt(n.b, level)) into.add(n.a!.str, block);
          if ((n.kind === K.Prop || (n.kind === K.Assign && n.a!.kind === K.Dot)) && isAt(n.b, level)) into.add(n.a!.str, null);
          for (const p of (n.kind === K.Decl || n.kind === K.Param) && n.a!.kind === K.ObjectPat ? n.a!.list : []) if (p.kind === K.Prop && p.b!.kind === K.Ident && into.fields.has(p.a!.str)) into.add(p.b!.str, n.kind === K.Decl ? block : fn);
          for (let i = 0; f !== null && i < n.list.length && i < f.list.length; i++) if (f.list[i].a!.kind === K.Ident && isAt(n.list[i], level)) into.add(f.list[i].a!.str, f);
        }
        if (depth === 1 && n.kind === K.ForOf && n.a!.kind === K.Var && isAt(n.b, 0)) names[1].add(n.a!.list[0].a!.str, n);
        if (depth === 1 && n.kind === K.Call && n.a!.str === "forEach" && isAt(n.a!.a, 0) && n.list.at(0)?.list.at(0) !== undefined) names[1].add(n.list[0].list[0].a?.str ?? "", n.list[0]);
      }
    }
    const stores: Found[] = [], sized: Node[] = [];
    let filledAt = Infinity, isRagged = hasRows;
    for (const found of this.all) {
      const n = found.n, isCall = n.kind === K.Call && n.a!.kind === K.Dot, adds = isCall && ["push", "unshift", "splice"].includes(n.a!.str);
      if (n.kind === K.Assign && n.a!.kind === K.Index && isAt(n.a!.a, depth)) stores.push(found);
      if (n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Dot && n.a!.str === "length" && isAt(n.a!.a, depth) && !(n.b!.kind === K.Num && n.b!.num === 0)) sized.push(n.a!);
      const row = depth === 0 ? null : n.kind === K.Assign && n.a!.kind === K.Index && isAt(n.a!.a, 0) ? n.b : (adds || (isCall && n.a!.str === "set")) && isAt(n.a!.a, 0) ? (n.list.at(-1) ?? null) : null;
      isRagged ||= isEmpty(row);
      const isPassed = (n.kind === K.Call || n.kind === K.New) && n.list.some(e => isAt(e, depth)) && first.n.kind !== K.Param && !LOOK.includes(n.a!.a?.str ?? "") && !COPY.includes(n.a!.str) && (n.kind === K.New || this.functions.get(n.a!.str) == null);
      const isReplaced = n.kind === K.Assign && isAt(n.a, depth) && !isEmpty(n.b) && !isAt(n.b, depth) && !(n.b!.kind === K.Call && isAt(n.b!.a!.a, depth));
      const isAtEnd = (index: Node): boolean => this.all.some(d => d.fn === found.fn && d.n.kind === K.Decl && d.n.a!.str === index.str && d.n.b?.kind === K.Dot && d.n.b!.str === "length");
      if (stores.at(-1) === found && n.a!.b!.kind === K.Ident && isAtEnd(n.a!.b!)) filledAt = Math.min(filledAt, n.pos);
      if (isReplaced || isPassed || (adds && isAt(n.a!.a, depth)) || (row !== null && !isEmpty(row) && !isAt(row, 1))) filledAt = Math.min(filledAt, n.pos);
    }
    if (depth === 1 && !isRagged) return;
    const isEarly = (place: Node): boolean => place.pos < filledAt && around.list.some(s => s.kind === K.Expr && s.a!.a === place);
    for (const s of sized) if (isEarly(s) && s.pos < (stores.at(0)?.n.pos ?? Infinity)) s.flags |= MAY_SKIP;
    for (const { n, outermost } of filledAt < Infinity ? stores.filter(each => each.n.a!.b!.kind === K.Num && isEarly(each.n.a!)) : stores) {
      const isInside = !isField && around !== this.program && around.pos <= n.pos && n.pos < around.end;
      const steps = this.stepsIn(isInside ? around : outermost);
      if (stores[0].n.a!.b!.num > 0 || steps.mayBeSkipped(n.a!.b!) || stores.every(each => steps.beginsAt(bare(each.n.a!.b!)) > 0)) n.a!.flags |= MAY_GROW | MAY_SKIP;
    }
  }
}
