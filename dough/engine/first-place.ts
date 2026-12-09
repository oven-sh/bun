"use dough";
// What fails in a module of Bun's without calling is said to fail at the first thing that the function looks up.
import { F, K, Node, T } from "../compiler/ast.ts";
import type { FuncInfo } from "./index.ts";

const LOOKED_UP = ["$natives", "$make", "$toClass", "$process", "$createFIFO", "$webStream", "$inherits", "$ERR_", "$HPE_"];
const BUILT_IN = ["Array", "Promise", "RegExp", "String"];

function isLookedUp(name: string): boolean {
  return name.startsWith("$") ? LOOKED_UP.some(start => name.startsWith(start)) : !BUILT_IN.includes(name);
}

function isShared(f: FuncInfo, name: Node, ifUnknown: boolean): boolean {
  return (f.body.vars.get(name.str) ?? f.scope.vars.get(name.str))?.captured ?? ifUnknown;
}

function among(f: FuncInfo, list: Node[]): Node | null {
  for (const n of list) {
    const found = firstIn(f, n);
    if (found !== null) return found;
  }
  return null;
}

function inPattern(f: FuncInfo, p: Node): Node | null {
  if (p.kind === K.Ident) return isShared(f, p, false) && !p.str.startsWith("$") ? p : null;
  if (p.kind === K.Rest) return inPattern(f, p.a!);
  if (p.kind === K.Prop) return (p.has(F.Computed) ? firstIn(f, p.a) : null) ?? inPattern(f, p.b!);
  if (p.kind === K.AssignPat) return firstIn(f, p.b) ?? inPattern(f, p.a!);
  if (p.kind !== K.ObjectPat && p.kind !== K.ArrayPat) return firstIn(f, p);
  for (const part of p.list) {
    const found = inPattern(f, part);
    if (found !== null) return found;
  }
  return null;
}

function assigned(f: FuncInfo, n: Node, to: Node): Node | null {
  if (to.kind === K.Ident) return isShared(f, to, n.kind === K.Assign) ? to : firstIn(f, n.b);
  if (to.kind !== K.Dot && to.kind !== K.Index) return firstIn(f, n.b) ?? inPattern(f, to);
  return n.op === T.Assign ? (firstIn(f, to.a) ?? firstIn(f, to.b) ?? firstIn(f, n.b) ?? n) : firstIn(f, to);
}

/** An object stands for a place without a text. */
function firstIn(f: FuncInfo, n: Node | null): Node | null {
  if (n === null) return null;
  switch (n.kind) {
    case K.Ident:
      return isLookedUp(n.str) ? n : null;
    case K.Func:
      return null;
    case K.Dot:
    case K.Index:
      return firstIn(f, n.a) ?? firstIn(f, n.b) ?? n;
    case K.Call:
    case K.New:
      if (n.a!.kind === K.Ident && n.a!.str === "require") return null;
      return firstIn(f, n.a) ?? among(f, n.list) ?? (n.a!.kind === K.Ident && n.a!.str.startsWith("$") ? null : n);
    case K.Decl:
      return n.b === null ? null : assigned(f, n, n.a!);
    case K.Assign:
    case K.Param:
      return assigned(f, n, n.a!);
    case K.Prop:
      return (n.has(F.Computed) ? firstIn(f, n.a) : null) ?? firstIn(f, n.b);
    case K.Object:
      return n.list.some(p => p.kind === K.Prop && p.a!.str === "__proto__") ? n : among(f, n.list);
    case K.ForIn:
    case K.ForOf:
      return firstIn(f, n.b) ?? firstIn(f, n.d);
    case K.DoWhile:
      return firstIn(f, n.d) ?? firstIn(f, n.a);
    case K.Try:
      return firstIn(f, n.a) ?? firstIn(f, n.c) ?? firstIn(f, n.d);
    default:
      return firstIn(f, n.a) ?? firstIn(f, n.b) ?? firstIn(f, n.c) ?? firstIn(f, n.d) ?? among(f, n.list);
  }
}

export function firstPlaceIn(f: FuncInfo): Node | null {
  return (f.node.has(F.SimpleParams) ? null : among(f, f.node.list)) ?? firstIn(f, f.node.a);
}
