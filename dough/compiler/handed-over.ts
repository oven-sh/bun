"use dough";
// Which part of a file is left to lib/usual/plain/interpreter.ts, if something in it cannot be compiled
import { F, K, Node, SyntaxErr, T } from "./ast.ts";
import { declaredNames } from "./names.ts";
import { parseEval } from "./parser.ts";
import { writesTo } from "./probes.ts";
import { partsOf } from "./sugar.ts";
import { Syntax, Text } from "./text.ts";

export const enum How {
  Strict = 1,
  Typed = 2,
  Statement = 4,
  /** It has no name of its own inside. */
  Declared = 8,
  Waits = 16,
}

export function wayTo(program: Node, pos: i32): Node[] {
  const way = [program];
  for (let next: Node | undefined = program; next !== undefined; next = partsOf(next).findLast(part => part.kind < K.TypeAlias && part.pos <= pos && pos < part.end)) if (next !== program) way.push(next);
  return way;
}

function isMethod(n: Node): boolean {
  return (n.kind === K.Prop || n.kind === K.Member) && n.has(F.Method | F.Getter | F.Setter | F.Ctor);
}

function hasOwnThis(n: Node): boolean {
  return n.kind === K.Func && !n.has(F.Arrow);
}

/** Whether there is such a node that belongs to the function around `n` */
export function hasFree(n: Node, kind: K): boolean {
  if (n.kind === K.Class) return [n.a, ...n.list.map(m => (m.has(F.Computed) ? m.a : null))].some(part => part !== null && hasFree(part, kind));
  return n.kind === kind || (n.kind < K.TypeAlias && !hasOwnThis(n) && partsOf(n).some(part => hasFree(part, kind)));
}

function stops(n: Node): boolean {
  return n.kind === K.Yield || n.kind === K.Await || ((n.kind === K.ForOf || n.kind === K.Var) && n.has(F.Async)) || (n.kind < K.TypeAlias && n.kind !== K.Func && partsOf(n).some(stops));
}

function leaves(n: Node, labels: string[], inLoop: boolean, inSwitch: boolean): boolean {
  if (n.kind === K.Break || n.kind === K.Continue) return n.str !== "" ? !labels.includes(n.str) : !(inLoop || (inSwitch && n.kind === K.Break));
  if (n.kind <= K.Param || n.kind >= K.TypeAlias || n.kind === K.Return) return n.kind === K.Return;
  return partsOf(n).some(part => leaves(part, n.kind === K.Labeled ? [...labels, n.str] : labels, inLoop || (n.kind >= K.For && n.kind <= K.DoWhile), inSwitch || n.kind === K.Switch));
}

function lacksSecret(n: Node, known: string[]): boolean {
  if (n.kind >= K.TypeAlias) return false;
  if ((n.kind === K.PrivateName || (n.kind === K.Dot && n.has(F.Private))) && !known.includes(n.str)) return true;
  const inside = n.kind === K.Class ? [...known, ...n.list.filter(m => m.has(F.Private)).map(m => m.a!.str)] : known;
  return partsOf(n).some(part => lacksSecret(part, inside));
}

function isBeyondIt(n: Node, definesFields: boolean): boolean {
  if (n.kind >= K.TypeAlias) return n.kind === K.Enum || n.kind === K.Namespace;
  if (n.kind === K.Class && (n.c !== null || !definesFields)) return true;
  if ((n.kind === K.Member || n.kind === K.Param) && (n.list.length > 0 || (n.kind === K.Member && n.has(F.Accessor)))) return true;
  if ((n.kind === K.Try && n.b !== null && stops(n.b)) || (n.kind === K.ImportCall && (n.b !== null || n.str !== "")) || (n.kind >= K.Import && n.kind <= K.ExportDecl)) return true;
  if ((n.kind === K.Unary && n.op === T.Delete && n.a!.a?.kind === K.Super) || (n.kind === K.Dot && (n.str === "callee" || n.str === "caller"))) return true;
  return partsOf(n).some(part => isBeyondIt(part, definesFields));
}

function isAlike(a: Node, b: Node): boolean {
  if (a.kind >= K.TypeAlias) return a.kind === b.kind;
  const ours = partsOf(a), theirs = partsOf(b);
  return a.kind === b.kind && a.str === b.str && a.op === b.op && ours.length === theirs.length && ours.every((part, i) => isAlike(part, theirs[i]));
}

function isNameless(n: Node): boolean {
  return (n.kind === K.Func || n.kind === K.Class) && n.str === "";
}

/** Whether a call that gives the value of `n` can stand in its place */
function isValueIn(above: Node, n: Node, further: Node | undefined): boolean {
  if (n.kind >= K.ArrayPat || [K.Omitted, K.Prop, K.Member, K.StaticBlock, K.Spread, K.Super, K.Quasi, K.PrivateName].includes(n.kind)) return false;
  switch (above.kind) {
    case K.Call:
    case K.New:
      return above.a !== n || n.kind === K.Func || n.kind === K.Class;
    case K.Prop:
    case K.Member:
      return above.a === n ? above.has(F.Computed) : above.b === n && further?.kind !== K.ObjectPat && !isMethod(above) && !above.has(F.Shorthand) && !(above.has(F.Computed) && isNameless(n));
    case K.Assign:
    case K.AssignPat:
    case K.Param:
    case K.Decl:
    case K.ForIn:
    case K.ForOf:
      return above.b === n;
    case K.Expr:
      return n.kind !== K.Str;
    case K.ExportDefault:
      return !isNameless(n);
    case K.Unary:
      return above.op !== T.Delete && above.op !== T.Typeof;
    case K.Func:
    case K.Class:
      return above.a === n;
    case K.Try:
      return false;
    case K.Dot:
    case K.Index:
      return n.kind !== K.Dot && n.kind !== K.Index && n.kind !== K.Call && n.kind !== K.NonNull;
    default:
      return above.kind > K.ClassDecl || [K.Array, K.Seq, K.Template, K.Binary, K.Logical, K.Cond, K.Spread, K.Yield, K.Await].includes(above.kind);
  }
}

export class Part {
  constructor(
    /** From the top of the file down to it */
    readonly way: Node[],
    readonly text: string,
    /** What is to be added to a position in the file */
    readonly shift: int,
    readonly how: i32,
    readonly name: string,
  ) {}

  get node(): Node {
    return this.way.at(-1)!;
  }

  holds(pos: i32): boolean {
    return this.node.pos <= pos && pos < this.node.end;
  }
}

export class Parts {
  constructor(
    private readonly program: Node,
    private readonly src: string,
    private readonly isTyped: boolean,
    private readonly definesFields: boolean,
    private readonly mayWait: boolean,
    private readonly isLaxAt: (pos: i32) => boolean,
  ) {}

  /** From the inside out */
  around(pos: i32): Part[] {
    const way = wayTo(this.program, pos), all: Part[] = [];
    let widest: Part | null = null;
    for (let i = way.length - 1; i > 0; i--) {
      const n = way[i], part = this.partAt(way.slice(0, i + 1)), isWhole = n.kind > K.Program || n.kind === K.Func || n.kind === K.Class;
      if (isWhole && widest !== null) all.push(widest), (widest = null);
      if (part !== null && isWhole) all.push(part);
      else if (part !== null) widest = part;
    }
    return all;
  }

  private partAt(way: Node[]): Part | null {
    const n = way.at(-1)!, above = way.at(-2)!, isDeclared = n.kind === K.FuncDecl || n.kind === K.ClassDecl, isStatement = n.kind > K.Program && !isDeclared, it = isDeclared ? n.a! : n, isLax = this.isLaxAt(n.pos);
    const f = way.slice(0, -1).findLast(each => each.kind === K.Func), own = way.slice(0, -1).findLast(each => hasOwnThis(each) || each.kind === K.Member), waits = isStatement && f === undefined && this.mayWait && stops(n);
    if (isStatement ? !this.standsAlone(n, above, isLax) : isDeclared ? !this.isReplaced(n, above, way.at(-3), isLax) : !isValueIn(above, n, way.at(-3))) return null;
    if (hasFree(n, K.Super) || (stops(n) && !waits) || lacksSecret(n, []) || isBeyondIt(n, this.definesFields) || (own?.kind === K.Func && own!.has(F.Derived) && hasFree(n, K.This))) return null;
    const written = this.src.slice(it.pos, it.end), cut = written.startsWith("abstract") && isDeclared ? written.indexOf("class") : 0, before = waits ? "(async () => {" : isStatement ? "" : "(";
    const text = before + written.slice(cut) + (waits ? "\n})" : isStatement ? "" : "\n)"), how = (isLax ? 0 : How.Strict) | (this.isTyped ? How.Typed : 0) | (isStatement ? How.Statement : 0) | (n.kind === K.FuncDecl ? How.Declared : 0) | (waits ? How.Waits : 0);
    try {
      const first = parseEval(new Text(text, this.isTyped ? Syntax.TypeScript : 0), !isLax, true, false, false, false).list;
      if (first.length !== 1 || !isAlike(it, waits ? first[0].a!.a!.list[0] : isStatement ? first[0] : first[0].a!)) return null;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      return null;
    }
    const isCalled = isNameless(n) && above.b === n && (above.kind !== K.Assign || above.op === T.Assign || above.op >= T.AndAndEq) && (above.a!.kind === K.Ident || above.kind === K.Prop || above.kind === K.Member);
    return new Part(way.slice(), text, before.length - it.pos - cut, how, !isCalled || above.a!.str === "__proto__" ? it.str : above.a!.kind === K.Num ? String(above.a!.num) : above.a!.str);
  }

  private standsAlone(n: Node, above: Node, isLax: boolean): boolean {
    const declares = (part: Node): boolean => part.kind === K.FuncDecl || (part.kind > K.Param && part.kind < K.TypeAlias && partsOf(part).some(declares));
    if (n.kind > K.With || [K.Decl, K.Case, K.Empty].includes(n.kind) || ((n.kind === K.Expr || n.kind === K.Throw) && !stops(n)) || above.kind === K.Labeled || leaves(n, [], false, false) || (isLax && declares(n))) return false;
    if (n.kind === K.Block) return above.kind === K.Block || above.kind === K.Program;
    if (n.kind !== K.Var) return true;
    const names = new Set<string>();
    declaredNames(n, names);
    return !n.has(F.Declare) && n.op !== T.Using && !(above.kind >= K.For && above.kind <= K.ForOf && above.a === n) && (n.op !== T.Const || [...names].every(name => writesTo(name, this.program) === 0));
  }

  private isReplaced(n: Node, above: Node, further: Node | undefined, isLax: boolean): boolean {
    if (n.a!.str === "" || n.has(F.Declare) || n.a!.has(F.Declare) || (n.kind === K.FuncDecl && n.a!.a === null)) return false;
    if (n.kind === K.ClassDecl || above.kind === K.Program || above.kind === K.ExportDecl || above.kind === K.ExportDefault) return true;
    return above.kind === K.Block && (further?.kind === K.Func || !isLax);
  }
}
