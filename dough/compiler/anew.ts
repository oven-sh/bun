"use dough";
import { F, K, Node, T } from "./ast.ts";
import { each, twinOf } from "./borders.ts";
import { Module } from "./ir.ts";
import { named, partsOf } from "./sugar.ts";

const PLAIN = new Map<T, T>([[T.PlusEq, T.Plus], [T.MinusEq, T.Minus], [T.StarEq, T.Star], [T.SlashEq, T.Slash], [T.PercentEq, T.Percent]]);

function isNumber(type: Node | null): boolean {
  return type?.kind === K.TRef && type!.str === "number";
}

/** Nothing else in `all` has that name, and no function or class gets at it. */
function isAlone(all: Node[], name: string, d: Node): boolean {
  let is = true;
  const has = (n: Node): boolean => (n.kind === K.Ident || n.kind === K.TTypeof || n.kind === K.Func || n.kind === K.Class ? n.str === name || n.str.startsWith(name + ".") : false) || partsOf(n).some(has);
  for (const s of all) each(s, n => void (is &&= n === d || !(n.kind === K.Func || n.kind === K.Class ? has(n) : (n.kind === K.Decl || n.kind === K.Param) && has(n.a!)) && !(n.kind === K.Try && n.b !== null && has(n.b)) && !((n.kind === K.Decl || n.kind === K.As) && [n.b, n.c].some(t => t !== null && t.kind >= K.TypeAlias && has(t)))));
  return is;
}

function rename(n: Node, from: string, to: string): void {
  if (n.kind === K.Ident && n.str === from) (n.raw = from.startsWith("%") ? n.raw : from), (n.str = to);
  if (n.kind === K.Prop && n.has(F.Shorthand) && n.b?.str === from) (n.flags &= ~F.Shorthand), (n.b = n.b === n.a ? named(from, n) : n.b);
  const isKey = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed);
  for (const part of n.kind < K.TypeAlias ? partsOf(n) : []) if (!isKey || part !== n.a) rename(part, from, to);
}

function split(m: Module, all: Node[], from: int, d: Node): void {
  let name = d.a!.str;
  const isSet = (s: Node): boolean => s.kind === K.Expr && s.a!.kind === K.Assign && s.a!.a!.kind === K.Ident && s.a!.a!.str === name && (s.a!.op === T.Assign || PLAIN.has(s.a!.op));
  if (!all.some((s, i) => i >= from && isSet(s)) || !isAlone(all, name, d)) return;
  for (let i = from; i < all.length; i++) {
    if (!isSet(all[i])) continue;
    const set = all[i].a!, again = new Node(K.Decl, set.pos), next = "%" + d.a!.str + set.pos;
    again.end = set.end;
    again.a = named(next, set.a!);
    again.b = set.op === T.Assign ? set.b : set;
    again.c = twinOf(m, d.c!);
    again.c!.pos = set.pos;
    if (set.op !== T.Assign) (set.kind = K.Binary), (set.op = PLAIN.get(set.op)!);
    all[i].kind = K.Var;
    all[i].op = T.Let;
    all[i].a = null;
    all[i].list.push(again);
    for (const later of all.slice(i + 1)) rename(later, name, next);
    name = next;
  }
}

/** `x = ...;` right in the block that declares the number `x` declares another variable, of which more may be known. */
export function declareAnew(m: Module, program: Node): void {
  each(program, n => {
    const isPlain = n.kind === K.Func && n.a?.kind === K.Block && !n.has(F.ExprBody) && n.list.every(p => p.b === null || p.b.kind <= K.Str);
    for (const p of isPlain ? n.list : []) if (p.a!.kind === K.Ident && isNumber(p.c) && !p.has(F.ParamProp | F.Optional | F.Rest)) split(m, n.a!.list, 0, p);
    for (let i = 0; n.kind === K.Block && i < n.list.length; i++) {
      for (const d of n.list[i].kind === K.Var && n.list[i].op === T.Let ? n.list[i].list.slice() : []) if (d.a!.kind === K.Ident && d.b !== null && isNumber(d.c) && !d.a!.str.startsWith("%")) split(m, n.list, i + 1, d);
    }
  });
}
