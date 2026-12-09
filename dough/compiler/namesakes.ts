"use dough";
import { F, K, Node, T } from "./ast.ts";
import { declaredNames } from "./names.ts";
import { partsOf } from "./sugar.ts";

function hoisted(n: Node, into: Set<string>): void {
  if (n.kind === K.Var && n.op === T.Var) declaredNames(n, into);
  for (const part of partsOf(n)) if (part.kind !== K.Func) hoisted(part, into);
}

function declaredBy(s: Node, into: Set<string>): void {
  const d = s.kind === K.ExportDecl ? s.a! : s;
  if (d.kind === K.Enum || d.kind === K.Namespace) into.add(d.str);
  else if (d.kind === K.Var || d.kind === K.FuncDecl || d.kind === K.ClassDecl) declaredNames(d, into);
}

/** Where one of the names that `program` imports stands for something else */
export function namesakes(program: Node): Node[] {
  const names = new Set<string>(program.list.filter(s => s.kind === K.Import).flatMap(s => s.list.map(spec => spec.raw))), found: Node[] = [];
  const visit = (n: Node, hidden: string[]): void => {
    if (n.kind === K.Ident && hidden.includes(n.str)) found.push(n);
    const own = new Set<string>(), caught = new Set<string>();
    if (n.kind === K.Func) n.list.forEach(p => declaredNames(p, own)), hoisted(n, own);
    if (n.kind === K.Class || (n.kind === K.Func && !n.has(F.Method | F.Getter | F.Setter))) own.add(n.str);
    if (n.kind === K.Block || n.kind === K.Namespace) for (const s of n.list) declaredBy(s, own);
    if (n.kind === K.Switch) for (const each of n.list) for (const s of each.list) declaredBy(s, own);
    if (n.kind >= K.For && n.kind <= K.ForOf && n.a !== null) declaredBy(n.a, own);
    if (n.kind === K.Try && n.b !== null) declaredNames(n.b, caught);
    const inside = [...hidden, ...[...own].filter(name => names.has(name))];
    for (const part of partsOf(n)) visit(part, n.kind === K.Try && (part === n.b || part === n.c) ? [...inside, ...[...caught].filter(name => names.has(name))] : n.kind === K.Switch && part === n.a ? hidden : inside);
  };
  if (names.size > 0) visit(program, []);
  return found;
}
