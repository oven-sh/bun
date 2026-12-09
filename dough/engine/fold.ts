"use dough";
import { stackGuard } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import { Arith, arithmetic, BindingKind, erased, FuncInfo, isDecorated, isErased, isField, isUnread, Module, unwrapExport } from "./index.ts";

/** Turns `n` into a literal. */
export function literalOf(n: Node, value: number | string): void {
  n.kind = typeof value === "number" ? K.Num : K.Str;
  n.a = n.b = null;
  if (typeof value === "number") n.num = value;
  else n.str = value;
}

function textOf(template: Node): string | undefined {
  let text = "";
  for (const part of template.list) {
    const value = part.kind === K.Quasi ? part.str : constantOf(part);
    if (value === undefined) return undefined;
    text += String(value);
  }
  return text;
}

/** The value of an expression that is made of literals. */
export function constantOf(n: Node): number | string | undefined {
  stackGuard();
  if (n.kind === K.Num) return n.num;
  if (n.kind === K.Str) return n.str;
  if (n.kind === K.Template) return textOf(n);
  if (n.kind === K.As) return constantOf(n.a!);
  if (n.kind === K.Dot) return n.str === "length" && n.a!.kind === K.Str ? n.a!.str.length : undefined;
  if (n.kind !== K.Unary && (n.kind !== K.Binary || n.op > T.Caret)) return undefined;
  const a = constantOf(n.a!);
  if (n.kind === K.Unary)
    return typeof a !== "number" ? undefined : n.op === T.Minus ? -a : n.op === T.Plus ? a : n.op === T.Tilde ? ~a : undefined;
  const b = a === undefined ? undefined : constantOf(n.b!);
  if (typeof a === "number" && typeof b === "number") return arithmetic((n.op - T.Plus) as Arith, a, b) as number;
  return a !== undefined && b !== undefined && n.op === T.Plus ? String(a) + String(b) : undefined;
}

/** What is computed from two numbers becomes a number. */
export function foldNumbers(n: Node): boolean {
  if (n.kind !== K.Binary || n.op > T.Caret || n.a!.kind !== K.Num || n.b!.kind !== K.Num) return false;
  const value = constantOf(n) as number;
  if (!(value < Infinity && 1 / value > 0)) return false;
  literalOf(n, value);
  return true;
}

function isInert(n: Node): boolean {
  stackGuard();
  if (n.kind === K.As || n.kind === K.NonNull) return isInert(n.a!);
  if (n.kind === K.Template) return n.list.length === 1;
  if (n.kind !== K.Class) return [K.Num, K.Str, K.BigInt, K.Null, K.True, K.False, K.Func].includes(n.kind);
  const isPlain = (m: Node): boolean =>
    m.kind !== K.StaticBlock && !m.has(F.Computed) && (!m.has(F.Static) || !isField(m) || m.b === null || isInert(m.b!));
  return n.a === null && !isDecorated(n) && n.list.every(m => isErased(m) || isPlain(m));
}

function isNullish(n: Node): boolean {
  return n.kind === K.Null || (n.kind === K.Ident && n.str === "undefined") || (n.kind === K.Unary && n.op === T.Void && isInert(n.a!));
}

/** 1 or 0, or -1 if it has to be computed */
function truthOfInert(n: Node): int {
  stackGuard();
  const value = constantOf(n);
  if (value !== undefined) return value ? 1 : 0;
  if (n.kind === K.False || isNullish(n) || (n.kind === K.Ident && n.str === "NaN")) return 0;
  if (n.kind === K.True || n.kind === K.Func || (n.kind === K.Ident && n.str === "Infinity")) return 1;
  const inner = n.kind === K.Unary && (n.op === T.Bang || n.op === T.Typeof) ? truthOfInert(n.a!) : -1;
  return inner < 0 ? -1 : n.op === T.Bang ? 1 - inner : 1;
}

/** What is left once Bun has taken away what is decided, so that a function gets the name of where it is put */
export function leftByBun(given: Node): Node {
  stackGuard();
  const n = erased(given);
  if (n.kind === K.Seq) return n.list.slice(0, -1).every(it => truthOfInert(it) >= 0) ? leftByBun(n.list[n.list.length - 1]) : n;
  if (n.kind !== K.Cond && n.kind !== K.Logical) return n;
  const left = leftByBun(n.a!), truth = left.kind === K.Class && n.kind === K.Logical && n.op !== T.AndAnd ? 1 : truthOfInert(left);
  if (truth < 0) return n;
  if (n.kind === K.Cond) return leftByBun(truth === 1 ? n.b! : n.c!);
  return (n.op === T.Nullish ? isNullish(left) : (n.op === T.AndAnd) === (truth === 1)) ? leftByBun(n.b!) : left;
}

/** Bun runs such a statement of a file before the others. */
export function isMovedUp(s: Node): boolean {
  const d = unwrapExport(s);
  return (d.kind === K.ClassDecl || d.kind === K.ExportDefault) && !d.has(F.Declare) && isInert(d.a!);
}

export function isImportUsed(f: FuncInfo, spec: Node): boolean {
  const v = f.scope.vars.get(spec.raw);
  return v !== undefined && v.kind === BindingKind.Import && v.used;
}

/** `n` is `a.b`, and `a` is all that `from` exports. It becomes a name, whose `a` is what a call gets as `this`. */
function importDirectly(n: Node, from: Module, top: FuncInfo): void {
  const name = "%" + n.a!.str + "." + n.str;
  if (!top.scope.vars.has(name)) {
    const i = from.exported(n.str);
    if (i === null || isUnread(i) || top.code.imports.length >= 65535) return;
    const v = top.scope.declare(name, BindingKind.Import);
    v.captured = true;
    v.members = i.members;
    v.index = top.code.imports.push(i) - 1;
    if (n.str !== i.name) top.origin.source.callImport(v.index, n.str);
  }
  n.kind = K.Ident;
  n.str = name;
}

/** Once the module is linked, more is known about what it imports. */
export function foldImports(f: FuncInfo): void {
  const top = f.origin.top!;
  for (const n of f.unit.importedMembers) {
    const v = n.a?.kind === K.Ident ? top.scope.vars.get(n.a.str) : undefined;
    if (v === undefined) continue;
    const members = v.members, known = members !== null && members.areFinal ? members.constants.get(n.str) : undefined;
    f.origin.dependsOnOthers ||= known !== undefined || v.module !== null;
    if (known !== undefined) literalOf(n, known);
    else if (v.module !== null) importDirectly(n, v.module!, top);
  }
  f.unit.importedMembers.length = 0;
}
