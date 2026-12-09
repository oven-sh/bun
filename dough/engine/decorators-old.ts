"use dough";
// For `experimentalDecorators`: a list of decorators becomes the pairs that decorators.ts takes, with what `emitDecoratorMetadata` adds.
import { stackGuard } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import { isField, parametersOf } from "./index.ts";

function made(kind: K, at: Node, str: string, a: Node | null): Node {
  const n = new Node(kind, at.pos);
  n.end = at.end;
  n.str = str;
  n.a = a;
  return n;
}

const PRIMITIVES = new Map<string, string>([
  ["string", "String"],
  ["number", "Number"],
  ["boolean", "Boolean"],
  ["bigint", "?BigInt"],
  ["symbol", "?Symbol"],
  ["void", ""],
  ["undefined", ""],
  ["null", ""],
  ["never", ""],
  ["any", "Object"],
  ["unknown", "Object"],
  ["object", "Object"],
]);

function common(types: Node[]): string {
  const names = types.map(nameFor);
  const known = names.filter(name => name !== "");
  return known.length === 0 ? "" : known.every(name => name === known[0]) ? known[0] : "Object";
}

/** What stands for the type when the program runs: "" for nothing, and `?` in front of what may not exist. */
function nameFor(t: Node | null): string {
  stackGuard();
  if (t === null) return "Object";
  switch (t.kind) {
    case K.TRef:
      return PRIMITIVES.get(t.str) ?? "?" + t.str;
    case K.TUnion:
    case K.TInter:
      return common(t.list);
    case K.TCond:
      return common([t.c!, t.d!]);
    case K.TArray:
    case K.TTuple:
      return "Array";
    case K.TFunc:
      return "Function";
    case K.TReadonly:
      return t.a!.kind === K.TRef ? "Object" : nameFor(t.a);
    case K.TPred:
      return t.has(F.Asserts) ? "Object" : "Boolean";
    case K.TLit:
      return t.a!.kind === K.Str
        ? "String"
        : t.a!.kind === K.BigInt
          ? "?BigInt"
          : t.a!.kind === K.True || t.a!.kind === K.False
            ? "Boolean"
            : "Number";
    default:
      return "Object";
  }
}

function path(parts: string[], count: int, at: Node): Node {
  let n = made(K.Ident, at, parts[0], null);
  for (let i = 1; i < count; i++) n = made(K.Dot, at, parts[i], n);
  return n;
}

function valueFor(name: string, at: Node): Node {
  if (name === "") return made(K.Ident, at, "undefined", null);
  if (!name.startsWith("?")) return made(K.Ident, at, name, null);
  const parts = name.slice(1).split(".");
  let value = path(parts, parts.length, at);
  for (let count = parts.length; count > 0; count--) {
    const type = made(K.Unary, at, "", path(parts, count, at));
    const isMissing = made(K.Binary, at, "", type);
    const choice = made(K.Cond, at, "", isMissing);
    type.op = T.Typeof;
    isMissing.op = T.EqEqEq;
    isMissing.b = made(K.Str, at, "undefined", null);
    choice.b = made(K.Ident, at, "Object", null);
    choice.c = value;
    value = choice;
  }
  return value;
}

class Pairs {
  readonly all: Node[] = [];

  add(parameter: int, decorators: Node[]): void {
    for (const d of decorators) {
      const what = made(K.Num, d, "", null);
      what.num = parameter;
      this.all.push(what, d);
    }
  }

  addParameters(f: Node): void {
    const params = parametersOf(f);
    for (let i = 0; i < params.length; i++) this.add(i, params[i].list);
  }

  describe(key: string, name: string, at: Node): void {
    this.all.push(made(K.Str, at, "design:" + key, null), valueFor(name, at));
  }

  describeParameters(f: Node): void {
    const types = made(K.Array, f, "", null);
    for (const p of parametersOf(f)) types.list.push(valueFor(p.has(F.Rest) ? "Object" : nameFor(p.c), p));
    this.all.push(made(K.Str, f, "design:paramtypes", null), types);
  }

  describeMember(m: Node): void {
    const f = m.b;
    if ((m.flags & (F.Method | F.Getter | F.Setter)) === 0 || f === null) {
      if (!m.has(F.Declare)) this.describe("type", nameFor(m.c), m);
      return;
    }
    if (!m.has(F.Setter)) this.describe("type", m.has(F.Getter) ? nameFor(f.b) : "Function", m);
    this.describeParameters(f);
    if (m.has(F.Setter)) this.describe("type", nameFor(f.list[0]?.c ?? null), m);
    if (m.has(F.Method)) this.describe("returntype", f.b !== null ? nameFor(f.b) : f.has(F.Async) ? "Promise" : "", m);
  }

  putIn(list: Node[]): void {
    list.length = 0;
    for (const n of this.all) list.push(n);
  }
}

export function pairUpDecorators(c: Node, describes: boolean): void {
  const ofClass = new Pairs();
  ofClass.add(-1, c.c?.list ?? []);
  for (const m of c.list) {
    if (m.b?.has(F.Declare) === true) m.list.length = 0;
    if (m.kind !== K.Member || m.b?.has(F.Declare) === true) continue;
    const pairs = m.has(F.Ctor) ? ofClass : new Pairs();
    pairs.add(-1, m.list);
    if (!isField(m) && m.b !== null) pairs.addParameters(m.b!);
    if (pairs.all.length === 0) continue;
    if (describes && m.has(F.Ctor)) pairs.describeParameters(m.b!);
    if (m.has(F.Ctor)) continue;
    if (describes) pairs.describeMember(m);
    pairs.putIn(m.list);
  }
  if (ofClass.all.length > 0) ofClass.putIn((c.c ??= made(K.Seq, c, "", null)).list);
}

/** Only declarations have them. */
export function dropDecorators(c: Node): void {
  c.c = null;
  for (const m of c.list) {
    m.list.length = 0;
    if (m.b?.kind === K.Func) for (const p of m.b.list) p.list.length = 0;
  }
}
