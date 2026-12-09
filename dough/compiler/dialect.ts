"use dough";
import { getenv } from "dough";
import { K, Node } from "./ast.ts";

export const INTEGERS = "int Int i8 u8 i16 u16 i32 u32 i64 u64 usize".split(" ");
export const OWNERS = "Own View Gc Box Pinned Lasting Inline Fixed Value Resource Shared".split(" ");

/** Those of `names` to which the module gives no meaning of its own */
export function undeclared(ast: Node, names: string[]): string[] {
  const own = new Set<string>(), visit = (n: Node | null): void => {
    if (n === null || (n.kind === K.Import && n.str.split("/")[0] === "dough")) return;
    if ([K.TypeAlias, K.Interface, K.Class, K.Enum, K.TParam].includes(n.kind)) own.add(n.str);
    if (n.kind === K.ImportSpec) own.add(n.raw);
    for (const part of [n.a, n.b, n.c, n.d, ...n.list, ...n.targs]) visit(part);
  };
  visit(ast);
  return names.filter(name => !own.has(name));
}

export function namesOwners(ast: Node): boolean {
  return mentions(ast, undeclared(ast, OWNERS)) || ast.list.some(s => s.kind === K.Expr && s.a!.kind === K.Str && s.a!.str === "use owners") || getenv("DOUGH_OWNERS") !== undefined;
}

export function mentions(n: Node | null, names: string[]): boolean {
  if (n === null) return false;
  if (n.kind === K.Program) {
    const own = new Set<string>();
    for (const top of n.list) {
      const s = top.kind === K.ExportDecl ? top.a! : top;
      if (s.kind === K.Interface || s.kind === K.Enum || (s.kind === K.TypeAlias && s.a!.str !== "number")) own.add(s.str);
      if (s.kind === K.ClassDecl) own.add(s.a!.str);
      if (s.kind === K.Import && (s.str.startsWith(".") || s.str.startsWith("/"))) for (const spec of s.list) if (OWNERS.includes(spec.str)) own.add(spec.str);
    }
    const left = names.filter(name => !own.has(name));
    return n.list.some(part => mentions(part, left));
  }
  if (names.includes(n.kind === K.TRef || n.kind === K.ImportSpec ? n.str : "")) return true;
  const inside = (part: Node | null): boolean => mentions(part, names);
  return inside(n.a) || inside(n.b) || inside(n.c) || inside(n.d) || n.list.some(inside) || n.targs.some(inside) || n.list2.some(inside);
}

function placeOfWord(text: string, word: string): int {
  const isApart = (at: int, signs: string): boolean => at < 0 || at >= text.length || (((text.charCodeAt(at) | 32) - 97) >>> 0 >= 26 && !signs.includes(text[at]));
  let at = text.indexOf(word);
  while (at >= 0 && !(isApart(at - 1, '."') && isApart(at + word.length, '(":1368'))) at = text.indexOf(word, at + 1);
  return at;
}

/** By the look of it. It is not parsed. */
export function isPlainlyUsual(text: string): boolean {
  const isOwn = (word: string): boolean => ["type ", "interface ", "class ", "enum ", "const "].some(kind => placeOfWord(text, kind + word) >= 0);
  return !text.includes("dough", 12) && getenv("DOUGH_OWNERS") === undefined && !text.includes("use owners") && [...INTEGERS, ...OWNERS].every(word => placeOfWord(text, word) < 0 || isOwn(word));
}

/** Nothing in it is only Dough. */
export function looksUsual(ast: Node): boolean {
  return !mentions(ast, undeclared(ast, INTEGERS)) && !namesOwners(ast) && !ast.list.some(s => s.kind === K.Import && s.str.split("/")[0] === "dough");
}
