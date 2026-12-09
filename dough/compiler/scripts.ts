"use dough";
import { F, K, Node } from "./ast.ts";
import { Diag, Module, SK, Sym } from "./ir.ts";
import { Names } from "./names.ts";
import { Program } from "./program.ts";

export function isScript(s: Sym): boolean {
  return s.kind === SK.Func && s.node.a?.kind === K.Block && s.node.a.list.some(each => each.kind === K.Expr && each.a!.kind === K.Str && each.a!.str === "use script");
}

function isLiteral(n: Node | null): boolean {
  return n !== null && ([K.Num, K.Str, K.BigInt].includes(n.kind) || (n.kind === K.Unary && isLiteral(n.a)));
}

/** JavaScript gets these functions as they are written, with what they need of the module. */
export function scriptsOf(p: Program, m: Module): string[] {
  const names = new Names(), needed = new Set<Sym>([...m.exports.values()].filter(isScript)), lines: string[] = [];
  for (const s of needed) {
    for (const name of s.kind === SK.Func ? names.of(s.node).used.slice() : []) {
      const other = m.scope.get(name);
      if (other === undefined || other.node.has(F.Declare)) continue;
      const isCopied = other.kind === SK.Func || other.kind === SK.Enum || (other.kind === SK.Global && other.isConst && isLiteral(other.node.b));
      if (isCopied || other.from?.isLib === true || other.from?.isForeign === true) needed.add(other);
      else p.diags.push(new Diag("script", "What runs as a script cannot refer to '" + name + "'", m, s.node.pos, []));
    }
  }
  for (const top of m.ast.list) {
    const here = [...needed].filter(s => s.node.pos >= top.pos && s.node.pos < top.end);
    if (here.length === 0) continue;
    const isWhole = top.kind === K.Import || isScript(here[0]), from = isWhole || top.kind !== K.ExportDecl ? top : top.a!;
    lines.push(from.kind === K.Var ? here.map(s => "const " + (s.kind === SK.Func ? s.name + " = " : "") + m.src.slice(s.node.pos, s.node.end) + ";").join("") : m.src.slice(from.pos, from.end));
  }
  return lines;
}
