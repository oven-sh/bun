"use dough";
// `experimentalDecorators`, `emitDecoratorMetadata` and `useDefineForClassFields: false`, as Bun writes them out. The engine has the same in `decorators-old.ts`.
import { F, K, Node } from "./ast.ts";
import { each } from "./plainer.ts";
import { parametersOf } from "./program.ts";
import { rootIn } from "./reified.ts";
import { allDeclared, copyOf, named, statement } from "./sugar.ts";

const PRIMITIVES = new Map<string, string>([
  ["string", "String"], ["number", "Number"], ["boolean", "Boolean"], ["bigint", "BigInt"], ["symbol", "Symbol"], ["void", ""], ["undefined", ""], ["null", ""], ["never", ""], ["any", "Object"], ["unknown", "Object"], ["object", "Object"],
]);

function common(types: Node[]): string {
  const known = types.map(nameFor).filter(name => name !== "");
  return known.length === 0 ? "" : known.every(name => name === known[0]) ? known[0] : "Object";
}

/** What stands for the type when the program runs: "" for nothing, and `?` in front of what may not exist. */
function nameFor(t: Node | null): string {
  if (t?.kind === K.TRef) return PRIMITIVES.get(t!.str) ?? "?" + t!.str;
  if (t?.kind === K.TUnion || t?.kind === K.TInter) return common(t!.list);
  if (t?.kind === K.TCond) return common([t!.c!, t!.d!]);
  if (t?.kind === K.TArray || t?.kind === K.TTuple) return "Array";
  if (t?.kind === K.TFunc) return "Function";
  if (t?.kind === K.TReadonly) return t!.a!.kind === K.TRef ? "Object" : nameFor(t!.a);
  if (t?.kind === K.TPred) return t!.has(F.Asserts) ? "Object" : "Boolean";
  if (t?.kind !== K.TLit) return "Object";
  return t!.a!.kind === K.Str ? "String" : t!.a!.kind === K.BigInt ? "BigInt" : t!.a!.kind === K.True || t!.a!.kind === K.False ? "Boolean" : "Number";
}

function isField(m: Node): boolean {
  return m.kind === K.Member && !m.has(F.Method | F.Getter | F.Setter | F.Ctor) && !m.has(F.IndexSig) && !m.has(F.Accessor) && !m.a!.str.startsWith("#");
}

function keyOf(m: Node): Node {
  const made = copyOf(m.a!);
  if (!m.has(F.Computed) && made.kind === K.Ident) made.kind = K.Str;
  return made;
}

export class OldClasses {
  private readonly values = new Set<string>();
  private readonly root: string;

  constructor(
    private readonly program: Node,
    private readonly decorates: boolean,
    private readonly describes: boolean,
    private readonly assigns: boolean,
    private readonly help: Own<(name: string, args: Node[], at: Node) => Node>,
  ) {
    allDeclared(program, this.values);
    for (const s of program.list) for (const spec of s.kind === K.Import && !s.has(F.TypeOnly) ? s.list : []) if (!spec.has(F.TypeOnly)) this.values.add(spec.raw);
    this.root = rootIn(program);
  }

  private path(parts: string[], at: Node): Node {
    return parts.length === 1 ? named(parts[0], at) : statement("_0." + parts.slice(1).join(".") + ";", [named(parts[0], at)], at).a!;
  }

  private global(name: string, at: Node): Node {
    return this.values.has(name) ? this.path([this.root, name], at) : named(name, at);
  }

  private valueFor(name: string, at: Node): Node {
    if (!name.startsWith("?")) return name === "" ? statement("void 0;", [], at).a! : this.global(name, at);
    const parts = name.slice(1).split("."), from = this.values.has(parts[0]) ? [] : [this.root];
    let made = this.path([...from, ...parts], at);
    for (let count = parts.length; count > 0; count--) made = statement('typeof _0 === "undefined" ? _1 : _2;', [this.path([...from, ...parts.slice(0, count)], at), this.global("Object", at), made], at).a!;
    return made;
  }

  private told(key: string, value: Node, at: Node): Node {
    return this.help("metadata", [this.global("Reflect", at), statement(JSON.stringify("design:" + key) + ";", [], at).a!, value], at);
  }

  private typesOf(f: Node): Node {
    const all = statement("[];", [], f).a!;
    all.list.push(...parametersOf(f).map(p => this.valueFor(p.has(F.Rest) ? "Object" : nameFor(p.c), p)));
    return this.told("paramtypes", all, f);
  }

  private about(m: Node): Node[] {
    const f = m.b, type = (name: string): Node => this.told("type", this.valueFor(name, m), m);
    if (!m.has(F.Method | F.Getter | F.Setter) || f === null) return m.has(F.Declare) ? [] : [type(nameFor(m.c))];
    if (m.has(F.Setter)) return [this.typesOf(f), type(nameFor(f.list.at(0)?.c ?? null))];
    if (m.has(F.Getter)) return [type(nameFor(f.b)), this.typesOf(f)];
    return [type("Function"), this.typesOf(f), this.told("returntype", this.valueFor(f.b !== null ? nameFor(f.b) : f.has(F.Async) ? "Promise" : "", m), m)];
  }

  private decorate(all: Node[], rest: Node[], at: Node): Node {
    const list = statement("[];", [], at).a!;
    list.list.push(...all);
    return this.help("decorate", [this.global("Reflect", at), list, ...rest], at);
  }

  private intoConstructor(c: Node, late: Node[]): void {
    if (!c.list.some(m => m.has(F.Ctor) && !m.b!.has(F.Declare))) c.list.push(statement(c.a === null ? "(class { constructor() {} });" : "(class extends _0 { constructor(..._1: any[]) { super(..._2); } });", [named("%above", c), named("%all", c), named("%all", c)], c).a!.list[0]);
    for (const m of c.list) if (m.has(F.Ctor)) m.a!.str = "constructor";
    const f = c.list.find(m => m.has(F.Ctor) && !m.b!.has(F.Declare))!.b!, isFirst = (s: Node): boolean => s.kind === K.Expr && s.a!.kind === K.Call && s.a!.a!.kind === K.Super;
    for (const p of this.assigns ? [] : f.list.filter(it => it.has(F.ParamProp))) {
      p.flags &= ~(F.ParamProp | F.Readonly);
      late.push(statement("this." + p.a!.str + " = _0;", [named(p.a!.str, p)], p));
    }
    const at = f.a!.list.findIndex(isFirst) + 1;
    for (const s of late.reverse()) f.a!.list.splice(at, 0, s);
  }

  /** What comes after the class. `name` is empty for an expression. */
  private lower(c: Node, name: string): Node[] {
    const ofClass = this.decorates ? (c.c?.list.splice(0) ?? []) : [], late: Node[] = [], statics: Node[] = [], first: Node[] = [], then: Node[] = [];
    const isNew = !this.decorates && (c.c !== null || c.list.some(m => m.kind === K.Member && m.list.length > 0));
    const assigns = this.assigns && !isNew && !c.list.some(m => m.has(F.Accessor) || (isField(m) && m.has(F.Computed) && !m.has(F.Static) && m.a!.kind > K.Str));
    if (this.decorates) c.c = null;
    for (const m of c.list.filter(it => it.kind === K.Member)) {
      const f = m.has(F.Method | F.Getter | F.Setter | F.Ctor) ? m.b : null, all = this.decorates ? m.list.splice(0) : [], isReal = name !== "" && f?.has(F.Declare) !== true;
      for (const [i, p] of f === null || !this.decorates ? [] : [...parametersOf(f).entries()]) for (const d of p.list.splice(0)) all.push(this.help("param", [statement(i + ";", [], d).a!, d], d));
      if (m.has(F.Ctor) && isReal) ofClass.push(...all);
      if (m.has(F.Ctor) && isReal && this.describes && ofClass.length > 0) ofClass.push(this.typesOf(f!));
      const isDecorated = isReal && !m.has(F.Ctor) && all.length > 0;
      if (isDecorated && this.describes) all.push(...this.about(m));
      if (isDecorated) (m.has(F.Static) ? then : first).push(statement("void _0;", [this.decorate(all, [this.path(m.has(F.Static) ? [name] : [name, "prototype"], m), keyOf(m), statement(f === null ? "void 0;" : "null;", [], m).a!], m)], m));
      if (!isField(m) || !(isDecorated || (assigns && !m.has(F.Static)))) continue;
      if (m.b !== null) (m.has(F.Static) ? statics : late).push(m.has(F.Static) ? statement("_0[_1] = _2;", [named(name, m), keyOf(m), m.b], m) : m.has(F.Computed) || m.a!.kind !== K.Ident ? statement("this[_0] = _1;", [keyOf(m), m.b], m) : statement("this." + m.a!.str + " = _0;", [m.b], m));
      m.b = null;
      m.flags |= F.Declare;
    }
    if (late.length > 0) this.intoConstructor(c, late);
    return [...statics, ...first, ...then, ...(ofClass.length > 0 && name !== "" ? [statement("(_0 = _1);", [named(name, c), this.decorate(ofClass, [named(name, c)], c)], c)] : [])];
  }

  private visit(n: Node): Node {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    each(n, part => this.visit(part));
    const holds = n.kind === K.Program || n.kind === K.Block || n.kind === K.Case;
    for (const s of holds ? n.list.slice() : []) {
      const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s;
      if (d.kind !== K.ClassDecl || d.has(F.Declare)) continue;
      this.done.add(d.a!);
      const at = n.list.indexOf(s) + 1;
      for (const more of this.lower(d.a!, d.a!.str).reverse()) n.list.splice(at, 0, more);
    }
    return n;
  }

  private readonly done = new Set<Node>();

  private rest(n: Node): Node {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    if (n.kind === K.Class && !this.done.has(n)) this.lower(n, "");
    each(n, part => this.rest(part));
    return n;
  }

  run(): void {
    this.visit(this.program);
    this.rest(this.program);
  }
}
