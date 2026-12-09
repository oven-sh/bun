"use dough";
// What the text of a function says, for who has to know before calling it
import { F, K, Node } from "../../compiler/ast.ts";
import { parse } from "../../compiler/parser.ts";
import { Syntax, Text } from "../../compiler/text.ts";
import { syntaxOf } from "../../engine/host/loader.ts";
import * as E from "../../engine/index.ts";

function childrenOf(n: Node): Node[] {
  const all = n.list.slice();
  for (const child of [n.a, n.b, n.c, n.d]) if (child !== null && child.kind < K.TypeAlias) all.push(child);
  return all;
}

function treeOf(f: E.Closure): Node | null {
  const { source, start, end } = f.code;
  for (const around of ["()", "{}"]) {
    const text = around === "()" ? "(" + source.slice(start, end) + ")" : "({" + source.slice(start, end) + "})";
    const tree = E.tryParsing(() => parse(new Text(text, syntaxOf(source.base, "") | Syntax.Module)));
    if (tree instanceof Node) return around === "()" ? tree.list[0].a : tree.list[0].a!.list[0].b;
  }
  return null;
}

function isAwait(n: Node): boolean {
  return n.kind === K.Await || ((n.kind === K.ForOf || n.kind === K.Var) && n.has(F.Async));
}

/** Not counting the functions in it */
export function awaits(f: E.Closure): boolean {
  const tree = treeOf(f);
  if (tree === null) return true;
  const work = childrenOf(tree);
  for (let n = work.pop(); n !== undefined; n = work.pop()) {
    if (isAwait(n)) return true;
    if (n.kind !== K.Func) for (const child of childrenOf(n)) work.push(child);
  }
  return false;
}

/** The names of the modules whose originals it asks for, or null if it may be any */
export function originalsAskedFor(f: E.Closure): string[] | null {
  const text = f.code.source.slice(f.code.start, f.code.end);
  if (text.includes("importOriginal")) return null;
  const names: string[] = [];
  for (const word of ["importActual", "requireActual"]) {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      const start = at + word.length + 2;
      const end = text.startsWith('("', start - 2) ? text.indexOf('"', start) : -1;
      if (end < 0) return null;
      names.push(text.slice(start, end));
    }
  }
  return names;
}
