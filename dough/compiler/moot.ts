"use dough";
import { Node } from "./ast.ts";
import { Diag, Found, Module } from "./ir.ts";
import { Program, Site } from "./program.ts";
import { TK, Type } from "./types.ts";

function membersOf(p: Program, t: Type): Type[] {
  const owned = p.types.owned(t);
  if (owned.kind === TK.Union) return owned.members.flatMap(m => membersOf(p, m));
  if (p.inside(owned) !== owned) return membersOf(p, p.inside(owned));
  return [owned.isNumber() && owned.enm === null ? p.types.f64 : owned];
}

/** The types of literals, which nothing else can be taken for */
function unnamedIn(p: Program, t: Type, seen: Type[]): Type[] {
  return membersOf(p, t).flatMap(m => {
    if (seen.includes(m) || m.kind <= TK.Any) return [];
    seen.push(m);
    const c = m.cls, isShape = m.kind === TK.Struct && c!.sym === null, parts = c === null ? (m.elem === null ? [] : [m.elem]) : isShape ? c.fields.map(f => f.type) : c.targs.slice();
    return [...(isShape && c!.decl === null && !c!.isTuple ? [m] : []), ...parts.flatMap(part => unnamedIn(p, part, seen))];
  });
}

export function isOfUnknown(d: Diag): boolean {
  return d.arm + (d.fn?.arm ?? "") !== "" || d.message.startsWith("unknown is not assignable");
}

const SIMPLE = ["string", "number", "boolean", "u8", "i8", "u16", "i16", "u32", "i32", "f32"];

/** It comes of taking `unknown` for something that nothing can make fit. */
export function isAbsurd(d: Diag): boolean {
  const arm = d.arm || (d.fn?.arm ?? "");
  if (arm !== "" && d.message.startsWith("Not all properties of a ")) return true;
  if (arm.startsWith("+") && !arm.startsWith("+*")) return SIMPLE.some(name => d.message.startsWith(name + " has no field") || d.message.startsWith("The type does not tell whether a " + name + " has"));
  return arm.startsWith("-") && (d.code === "member" || d.code === "arity" || d.message.startsWith("The type does not tell whether") || (d.code === "type" && [...SIMPLE, "undefined", "null"].some(name => d.message.startsWith(name + " is not ") || (d.message.startsWith("(") && !d.message.includes("]") && d.message.endsWith(" is not assignable to " + name)))));
}

/** Whether `n` says nothing that has not been found, as far as `d` goes. Null: as far as `unknown` goes */
export function agrees(p: Program, m: Module, n: Node, found: Found, d: Diag | null): boolean {
  const g = p.types.guesses!, wasNew = g.hasNewBearers, diags = p.diags.length, blamed = p.blamed.length;
  p.hints!.isIdle = p.types.isMusing = true;
  try {
    const said = membersOf(p, p.resolve(n, new Site(m, found.env, found.self))), got = membersOf(p, found.type);
    const isAmong = (t: Type, all: Type[]): boolean => all.some(other => other === t || p.types.sameShape(other, t)), gaps = (all: Type[]): int => all.map(t => t.toString()).join().split("unknown").length;
    if (d === null || isOfUnknown(d)) return gaps(got) <= gaps(said);
    if (gaps(got) < gaps(said)) return true;
    const unnamed = unnamedIn(p, found.type, []);
    if (unnamed.length > 0 && p.culpritsOf(d).some(t => unnamedIn(p, t, []).some(m => unnamed.includes(m)))) return false;
    return said.every(t => isAmong(t, got)) && got.every(t => isAmong(t, said) || (t.kind === TK.Undef && !d.message.includes("undefined")));
  } catch {
    return false;
  } finally {
    p.hints!.isIdle = p.types.isMusing = false;
    g.hasNewBearers = wasNew;
    p.diags.length = diags;
    p.blamed.length = blamed;
  }
}
