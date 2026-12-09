"use dough";
import { F, K, Node, T } from "./ast.ts";
import { bare, each, twinOf } from "./borders.ts";
import { Module } from "./ir.ts";
import { declaredNames } from "./names.ts";
import { partsOf, pathOf } from "./sugar.ts";

const LARGEST = 1200, MOST = 9;
const CALLING = ["map", "forEach", "some", "every", "findIndex", "flatMap"], PICKING = ["find", "filter", "reduce"], LOOKING = ["indexOf", "includes", "join", "slice", "at", "concat", "entries", "keys"];
const APART = [K.Func, K.Class, K.FuncDecl, K.ClassDecl, K.Try, K.Await, K.Yield, K.Labeled, K.Str, K.Template];
const COPYING = ["Array", "Set", "Int8Array", "Uint8Array", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array"];
const LOOPS = [K.For, K.ForOf, K.ForIn, K.While, K.DoWhile];
/** They may call an accessor, a conversion, an iterator, or what they are given. */
const LOOKING_INTO = [K.Dot, K.Index, K.Spread, K.Unary, K.Update, K.Binary, K.Template, K.Call, K.New, K.ForOf, K.ForIn];

function isNumber(n: Node): boolean {
  return n.kind === K.Num || (n.kind === K.Unary && n.op === T.Minus && isNumber(n.a!)) || (n.kind === K.Binary && [T.Plus, T.Minus, T.Star, T.Slash].includes(n.op) && isNumber(n.a!) && isNumber(n.b!));
}

function isFlat(n: Node): boolean {
  return n.kind === K.Array && n.list.every(isNumber);
}

function isTable(n: Node): boolean {
  return n.kind === K.Array && n.list.length > 0 && (isFlat(n) || n.list.every(isFlat));
}

function isOfNames(pattern: Node | null): boolean {
  return pattern?.kind === K.ArrayPat && pattern!.list.every(e => e.kind === K.Ident);
}

/** `way`: from the name up to the program */
function onlyLooks(way: Node[], isOfRows: boolean, declared: Map<string, int>): boolean {
  let at = 0;
  const up = (): Node => {
    do at++;
    while (way[at].kind === K.As || way[at].kind === K.NonNull || way[at].kind === K.OptChain);
    return way[at];
  };
  const isRead = (): boolean => {
    const mine = way[at], around = up(), from = way[at - 1];
    if (around.kind === K.Assign || around.kind === K.Update || around.kind === K.ForOf || around.kind === K.ForIn || around.kind === K.Call || around.kind === K.Tagged) return around.a !== from;
    return mine.kind !== K.Call && ![K.ArrayPat, K.AssignPat, K.Rest].includes(around.kind) && !(around.kind === K.Unary && around.op === T.Delete) && !(around.kind === K.Prop && way[at + 1].kind === K.ObjectPat) && !way.slice(at).some((n, i) => n.kind === K.Assign && i > 0 && n.a === way[at + i - 1] && [K.Array, K.Object].includes(n.a!.kind));
  };
  const flat = (): boolean => {
    const around = up(), from = way[at - 1];
    if ((around.kind === K.Index && around.a === from) || (around.kind === K.Dot && around.str === "length")) return isRead();
    if (around.kind === K.Decl) return around.b === from && isOfNames(around.a);
    if (around.kind === K.Spread || (around.kind === K.ForOf && around.b === from)) return true;
    if (around.kind === K.New || around.kind === K.Call) return around.list.at(0) === from && COPYING.includes(pathOf(around.a).replace("Array.from", "Array")) && pathOf(around.a) !== "Array" && !declared.has(pathOf(around.a).split(".")[0]);
    return around.kind === K.Dot && isCalled(around.str, false);
  };
  const isCalled = (name: string, givesRows: boolean): boolean => {
    const call = up(), f = call.list.at(0);
    if (call.kind !== K.Call || call.a !== way[at - 1]) return false;
    if (LOOKING.includes(name)) return !givesRows;
    if (f?.kind !== K.Func || !f!.has(F.Arrow) || f!.list.length > (name === "reduce" ? 3 : 2) || f!.list.some(p => p.has(F.Rest))) return false;
    return givesRows ? CALLING.includes(name) && (f!.list.length === 0 || isOfNames(f!.list[0].a)) : CALLING.includes(name) || PICKING.includes(name);
  };
  if (!isOfRows) return flat();
  const around = up(), from = way[at - 1];
  if (around.kind === K.Index && around.a === from) return flat();
  if (around.kind === K.ForOf && around.b === from) return around.a!.kind === K.Var && isOfNames(around.a!.list[0].a);
  return around.kind === K.Dot && (around.str === "length" ? isRead() : isCalled(around.str, true));
}

/** Lists of numbers that nothing changes, and loops that go through them in a few rounds */
class Tables {
  private readonly all = new Map<string, Node>();
  private readonly numbers = new Map<string, number>();

  constructor(
    private readonly m: Module,
    program: Node,
  ) {
    const declared = new Map<string, int>(), way: Node[] = [];
    each(program, n => {
      const names = new Set<string>();
      if (n.kind === K.Decl || n.kind === K.Param) declaredNames(n, names);
      else if (n.kind === K.ImportSpec) names.add(n.raw);
      else if (n.kind === K.Func || n.kind === K.Class || (n.kind === K.Try && n.b !== null)) n.kind === K.Try ? declaredNames(n.b!, names) : names.add(n.str);
      for (const name of names) declared.set(name, (declared.get(name) ?? 0) + 1);
    });
    let hasBegun = false;
    for (const s of program.list) {
      for (const d of s.kind === K.Var && s.op === T.Const && !hasBegun ? s.list : []) {
        if (d.a!.kind !== K.Ident || d.b === null || declared.get(d.a!.str) !== 1) continue;
        if (isTable(bare(d.b))) this.all.set(d.a!.str, bare(d.b!));
        else if (d.b!.kind === K.Num) this.numbers.set(d.a!.str, d.b!.num);
      }
      hasBegun ||= this.runs(s, declared);
      for (const d of s.kind === K.Var ? s.list : []) if (d.a!.kind === K.Ident && !this.mayHoldCode(d.b, declared)) this.plain.add(d.a!.str);
    }
    const local = new Map<string, Node>();
    each(program, n => {
      for (const d of n.kind === K.Var && n.op === T.Const && !program.list.includes(n) ? n.list : []) if (d.a!.kind === K.Ident && d.b !== null && declared.get(d.a!.str) === 1 && isTable(bare(d.b!))) this.all.set(d.a!.str, bare(d.b!)), local.set(d.a!.str, d);
    });
    const isEarly = (name: Node): boolean => {
      const d = local.get(name.str);
      return d !== undefined && (name.pos < d.end || !way.some(n => n.kind === K.Block && n.list.some(s => s.kind === K.Var && s.list.includes(d))) || way.some(n => (n.kind === K.FuncDecl || n.kind === K.Switch) && n.pos > d.pos));
    };
    const visit = (n: Node): void => {
      if (n.kind === K.ExportSpec) this.all.delete(n.str);
      if (n.kind >= K.TypeAlias && n.kind !== K.Enum) return;
      way.unshift(n);
      const table = n.kind === K.Ident ? this.all.get(n.str) : undefined;
      if (table !== undefined && !(way[1].kind === K.Decl && way[1].a === n) && (isEarly(n) || !onlyLooks(way, !isFlat(table), declared))) this.all.delete(n.str);
      partsOf(n).forEach(visit);
      way.shift();
    };
    if (this.all.size > 0) visit(program);
  }

  /** Code of the program, that is */
  /** Variables that lead to no function of the program */
  private readonly plain = new Set<string>();

  private mayHoldCode(n: Node | null, declared: Map<string, int>): boolean {
    if (n === null || n.kind >= K.TypeAlias) return false;
    return n.kind === K.Func || n.kind === K.Class || (n.kind === K.Ident && declared.has(n.str) && !this.plain.has(n.str)) || partsOf(n).some(part => this.mayHoldCode(part, declared));
  }

  private runs(n: Node, declared: Map<string, int>): boolean {
    if (n.kind >= K.TypeAlias || n.kind === K.Func) return false;
    if (n.kind === K.Assign && this.mayHoldCode(n.b, declared)) this.plain.clear();
    const looksInto = LOOKING_INTO.includes(n.kind) || (n.kind === K.Assign && (n.op !== T.Assign || n.a!.kind !== K.Ident)) || (n.kind === K.Decl && n.a!.kind !== K.Ident);
    if (looksInto && partsOf(n).some(part => part.kind !== K.Block && (n.kind !== K.Decl || part === n.b) && this.mayHoldCode(part, declared))) return true;
    if (n.kind === K.Await || n.kind === K.StaticBlock || n.kind === K.Tagged) return true;
    if (n.kind === K.Member && !n.has(F.Static)) return false;
    if ((n.kind === K.Call || n.kind === K.New) && (pathOf(n.a) === "" || declared.has(pathOf(n.a).split(".")[0]) || n.list.some(e => !isNumber(e) && e.kind !== K.Str && e.kind !== K.Ident && e.kind !== K.Binary))) return true;
    return partsOf(n).some(part => this.runs(part, declared));
  }

  private tableOf(written: Node): Node | null {
    const n = bare(written);
    return n.kind === K.Ident ? (this.all.get(n.str) ?? null) : isTable(n) ? n : null;
  }

  private countOf(written: Node): number {
    const n = bare(written);
    return n.kind === K.Num ? n.num : n.kind === K.Ident ? (this.numbers.get(n.str) ?? NaN) : n.kind === K.Dot && n.str === "length" && n.a!.kind === K.Ident ? (this.all.get(n.a!.str)?.list.length ?? NaN) : NaN;
  }

  private itemOf(n: Node): Node | null {
    const list = n.kind !== K.Index ? null : bare(n.a!).kind === K.Ident ? this.tableOf(n.a!) : this.itemOf(bare(n.a!)), at = list === null ? null : bare(n.b!);
    return at?.kind === K.Num && Number.isInteger(at!.num) && at!.num < list!.list.length && list!.kind === K.Array ? list!.list[at!.num | 0] : null;
  }

  private moved(n: Node, at: Node): Node {
    const made = twinOf(this.m, n);
    made.pos = at.pos;
    made.end = at.end;
    if (n.a !== null) made.a = this.moved(n.a, at);
    if (n.b !== null) made.b = this.moved(n.b, at);
    return made;
  }

  /** `next`, `out`: the labels for what leaves the round, and the loop */
  private copy(n: Node, values: Map<string, Node>, next: string, out: string): Node {
    if (n.kind >= K.TypeAlias) return n;
    if (n.kind === K.Ident && values.has(n.str)) return this.moved(values.get(n.str)!, n);
    const made = twinOf(this.m, n), isLoop = LOOPS.includes(n.kind), part = (it: Node | null): Node | null => (it === null ? null : this.copy(it, values, isLoop ? "" : next, isLoop || n.kind === K.Switch ? "" : out));
    const label = n.str !== "" ? "" : n.kind === K.Continue ? next : n.kind === K.Break ? out : "";
    if (label !== "") (made.kind = K.Break), (made.str = label), this.used.add(label);
    if (n.kind !== K.Prop || n.has(F.Computed)) made.a = part(n.a);
    if (n.kind === K.Prop) made.flags &= ~F.Shorthand;
    made.b = part(n.b);
    made.c = part(n.c);
    made.d = part(n.d);
    for (let i = 0; i < made.list.length; i++) made.list[i] = part(made.list[i])!;
    if (made.kind === K.Decl && isOfNames(made.a) && made.b !== null) return made;
    const item = this.itemOf(made);
    return item !== null && isNumber(item) ? this.moved(item, n) : made;
  }

  private readonly used = new Set<string>();

  private labeled(label: string, parts: Node[], at: Node): Node {
    const block = new Node(K.Block, at.pos), made = new Node(K.Labeled, at.pos);
    block.end = made.end = at.end;
    block.list.push(...parts);
    made.str = label;
    made.a = block;
    return this.used.has(label) ? made : block;
  }

  /** What the names stand for in each round */
  private roundsOf(loop: Node): Map<string, Node>[] {
    const head = loop.a, name = head?.kind === K.Var && head!.op !== T.Var && head!.list.length === 1 ? head!.list[0].a : null, all: Map<string, Node>[] = [];
    if (name === null) return all;
    if (loop.kind === K.ForOf) {
      const rows = loop.has(F.Async) ? null : this.tableOf(loop.b!);
      if (rows === null || (isFlat(rows) ? name.kind !== K.Ident : !isOfNames(name) || rows.list.some(row => row.list.length < name.list.length))) return all;
      return rows.list.map(row => new Map<string, Node>(name.kind === K.Ident ? [[name.str, row]] : name.list.map((e, i) => [e.str, row.list[i]])));
    }
    const test = loop.b, step = loop.c?.kind === K.Expr ? loop.c!.a : loop.c, from = head!.list[0].b;
    if (name.kind !== K.Ident || from?.kind !== K.Num || test?.kind !== K.Binary || test!.op !== T.Lt || pathOf(test!.a) !== name.str || step?.kind !== K.Update || step!.op !== T.Inc || pathOf(step!.a) !== name.str) return all;
    let isWorthIt = false;
    each(loop.d!, n => void (isWorthIt ||= n.kind === K.Index && pathOf(n.b) === name.str && bare(n.a!).kind === K.Ident && this.tableOf(n.a!) !== null));
    for (let i = from!.num; isWorthIt && Number.isInteger(i) && i < this.countOf(test!.b!) && all.length <= MOST; i++) {
      const value = twinOf(this.m, from!);
      value.num = i;
      value.raw = value.str = "";
      all.push(new Map<string, Node>([[name.str, value]]));
    }
    return all;
  }

  private unroll(loop: Node): void {
    const rounds = this.roundsOf(loop), body = loop.d!;
    if (rounds.length === 0 || rounds.length > MOST) return;
    let size = 0;
    each(body, n => {
      const names = new Set<string>();
      if (n.kind === K.Decl || n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn) each(n.a!, it => void (it.kind === K.Ident && (it === bare(n.a!) || n.a!.kind !== K.Index) && names.add(it.str)));
      size += APART.includes(n.kind) || (n.kind === K.Var && n.op === T.Var) || [...names].some(name => rounds[0].has(name)) ? LARGEST : rounds.length;
    });
    if (size > LARGEST) return;
    const out = "%out" + loop.pos, whole = this.labeled(out, rounds.map((values, i) => this.labeled(out + "." + i, [this.copy(body, values, out + "." + i, out)], body)), loop);
    [loop.kind, loop.str, loop.flags] = [whole.kind, whole.str, 0];
    [loop.a, loop.b, loop.c, loop.d] = [whole.a, null, null, null];
    loop.list.push(...whole.list);
  }

  run(n: Node, isRepeated: boolean, isLabeled: boolean): void {
    if (n.kind >= K.TypeAlias) return;
    for (const part of partsOf(n)) this.run(part, isRepeated || n.kind === K.Func || (LOOPS.includes(n.kind) && part === n.d), n.kind === K.Labeled);
    if (isRepeated && !isLabeled && (n.kind === K.For || n.kind === K.ForOf)) this.unroll(n);
  }
}

export function unrollOverTables(m: Module, program: Node): void {
  if (!m.src.includes(".prototype") && !m.src.includes("eval")) new Tables(m, program).run(program, false, false);
}
