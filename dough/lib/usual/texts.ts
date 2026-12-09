// For plain/interpreter.ts
import { Node, SyntaxErr } from "../../compiler/ast.ts";
import { defaultNameIn } from "../../compiler/names.ts";
import { parse, parseDynamicFunction, parseEval, parseWrapped } from "../../compiler/parser.ts";
import { Syntax, Text } from "../../compiler/text.ts";

function listed(n: Node | null): unknown {
  if (n === null) return null;
  const parts: $Placed<unknown[]> = [], all: $Placed<unknown[]> = [];
  for (const part of n.list) parts.push(listed(part));
  for (const it of [n.kind as number, n.op as number, n.flags]) all.push(it);
  all.push(n.str);
  all.push(n.raw);
  for (const it of [n.num, n.pos, n.end]) all.push(it);
  for (const part of [n.a, n.b, n.c, n.d]) all.push(listed(part));
  all.push(parts);
  return all;
}

/** Names are only checked where functions are skipped. */
function treeBy(text: string, parse: (it: Text) => Node): unknown {
  try {
    parse(new Text(text, Syntax.Lazy));
    return listed(parse(new Text(text, 0)));
  } catch (e) {
    if (e instanceof SyntaxErr) throw new SyntaxError(e.message);
    throw e;
  }
}

export function $$treeOf(text: string, isStrict: boolean, inFunction: boolean, inMethod: boolean, inDerived: boolean): unknown {
  return treeBy(text, it => parseEval(it, isStrict, inFunction, inMethod, inDerived, false));
}

/** It is known to be right. */
export function $$treeOfPart(text: string, isStrict: boolean, isTyped: boolean): unknown {
  return listed(parseEval(new Text(text, isTyped ? Syntax.TypeScript : 0), isStrict, true, false, false, false));
}

/** Null if it is none */
export function $$treeOfFile(text: string, isTyped: boolean, isModule: boolean): unknown {
  const syntax = (isTyped ? Syntax.TypeScript : 0) | (isModule ? Syntax.Module : Syntax.Relaxed), read = (more: i32): Node => (isModule ? parse(new Text(text, syntax | more), false) : parseWrapped(new Text(text, syntax | more)));
  try {
    read(Syntax.Lazy);
    return listed(read(0));
  } catch (e) {
    if (e instanceof SyntaxErr) return null;
    throw e;
  }
}

export function $$defaultNameIn(path: string): string {
  return defaultNameIn(path);
}

export function $$treeOfFunction(text: string, endOfParameters: number): unknown {
  return treeBy(text, it => parseDynamicFunction(it, endOfParameters | 0));
}

export function $$putLaxly(x: unknown, key: unknown, value: unknown): void {
  $setLaxly(x, key, value);
}

export function $$notObject(isNull: boolean, text: string): unknown {
  $notObject(isNull, text);
}

export function $$notToTakeApart(name: string): unknown {
  $notToTakeApart(false, name);
}

export function $$notToCall(x: unknown, f: string, call: string): unknown {
  $notToCallAt(x, f + "\n" + call);
}

export function $$lacksPrivate(text: string): unknown {
  $lacksPrivate(text);
}

export function $$mustMake(f: unknown, text: string): void {
  $mustMake(f, text);
}

export function $$furnish(into: unknown, key: string, value: unknown): void {
  (into as $Record<unknown>).$hide(key, value);
}
