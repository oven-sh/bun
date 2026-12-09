"use dough";
import { F, K, Node, T } from "./ast.ts";
import { each, twinOf } from "./borders.ts";
import { Module } from "./ir.ts";
import { named, partsOf } from "./sugar.ts";

function has(n: Node, kinds: K[]): boolean {
  return kinds.includes(n.kind) || partsOf(n).some(part => has(part, kinds));
}

function isName(n: Node): boolean {
  return n.kind === K.Str && Number.isNaN(Number(n.str));
}

function whole(m: Module, n: Node): Node {
  const made = twinOf(m, n);
  made.a = n.a === null ? null : whole(m, n.a);
  made.b = n.b === null ? null : whole(m, n.b);
  made.c = n.c === null ? null : whole(m, n.c);
  for (let i = 0; i < n.list.length; i++) made.list[i] = whole(m, n.list[i]);
  return made;
}

/** `o[c ? "a" : "b"] += e;` is `if (c) o["a"] += e; else o["b"] += e;`, with `o` found first. */
export function chooseNamesFirst(m: Module, program: Node): void {
  each(program, s => {
    const n = s.kind === K.Expr && (s.a!.kind === K.Assign || s.a!.kind === K.Update) ? s.a! : null, place = n?.a ?? null, key = place?.kind === K.Index && !place!.has(F.Optional) ? place!.b! : null;
    if (key?.kind !== K.Cond || !isName(key!.b!) || !isName(key!.c!) || place!.a!.kind === K.Super || (place!.a!.kind === K.This && has(key!.a!, [K.Call])) || (n!.b !== null && has(n!.b!, [K.Func, K.Class, K.Object, K.Array, K.Template]))) return;
    const object = place!.a!, name = "%either" + s.pos, first = twinOf(m, s), second = twinOf(m, s), choice = twinOf(m, s);
    if (object.kind !== K.This) place!.a = named(name, object);
    place!.b = key!.c;
    second.a = whole(m, n!);
    place!.b = key!.b;
    choice.kind = K.If;
    [choice.a, choice.b, choice.c] = [key!.a, first, second];
    s.kind = K.Block;
    s.a = null;
    if (object.kind !== K.This) {
      const held = new Node(K.Var, object.pos), d = new Node(K.Decl, object.pos);
      held.op = T.Const;
      held.end = d.end = object.end;
      d.a = named(name, object);
      d.b = object;
      held.list.push(d);
      s.list.push(held);
    }
    s.list.push(choice);
  });
}
