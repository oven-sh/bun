"use dough";
// Bun's transpiler moves values and folds expressions, which changes what a function without a name is called. The host tells.
import { readFileSync } from "node:fs";
import { F, K, Node, PERHAPS, SURELY, T } from "./ast.ts";
import { bare, hides, isKeyOf } from "./reified.ts";
import { takenOutOf } from "./printed.ts";
import { partsOf } from "./sugar.ts";

const TAKE_VALUES = [K.Expr, K.Throw, K.Return, K.If, K.Switch];

function mentions(n: Node | null, name: string): int {
  if (n === null || n.kind >= K.TypeAlias || hides(n, name)) return 0;
  return n.kind === K.Ident ? Number(n.str === name) | 0 : partsOf(n).reduce<int>((sum, part) => (isKeyOf(n, part) ? sum : sum + mentions(part, name)), 0);
}

/** What it may be folded to */
function endsOf(value: Node): Node[] {
  const n = bare(value);
  if (n.kind === K.Func || n.kind === K.Class) return n.str === "" ? [n] : [];
  return (n.kind === K.Seq ? [n.list.at(-1)!] : n.kind === K.Cond ? [n.b!, n.c!] : n.kind === K.Logical ? [n.a!, n.b!] : []).flatMap<Node>(endsOf);
}

export class Called {
  private readonly files = new Map<string, string[]>();

  /** For each file a line with its path, and lines with a place, 1 for a class, and a name */
  constructor(file: string | undefined) {
    for (const part of file === undefined ? [] : readFileSync(file, "utf8").split("\0").slice(1)) this.files.set(part.slice(0, part.indexOf("\n")), part.split("\n").slice(1, -1));
  }

  /** Returns a class of which it is not known. */
  mark(path: string, program: Node): Node | undefined {
    const told = this.files.get(path), isMoving = !path.includes("/node_modules/");
    const later: Node[] = [], exported: Node[] = [], classes: Node[] = [];
    const ask = (f: Node, guess: string): void => {
      if (f.kind === K.Class) classes.push(f);
      const end = f.kind === K.Func ? (f.a?.pos ?? f.end) : (f.list.at(0)?.pos ?? f.end), isClass = f.kind === K.Class ? "1" : "0";
      const placeIn = (it: string): number => Number(it.slice(0, it.indexOf(" "))), line = told?.find(it => placeIn(it) >= f.pos && it[it.indexOf(" ") + 1] === isClass);
      f.raw = line !== undefined && placeIn(line) <= end ? SURELY + line.slice(line.indexOf(" ") + 3) : PERHAPS + guess;
    };
    const mayBeMoved = (block: Node, i: int, d: Node): boolean => {
      const name = d.a!.str, next = block.list.slice(i).find(s => s.kind !== K.Var && s.kind !== K.Empty && s.kind < K.TypeAlias), end = next === undefined ? block.list.length : block.list.indexOf(next);
      const isNear = block.list.slice(i, end).some(s => s.list.some(other => mentions(other.b, name) > 0)) || (next !== undefined && TAKE_VALUES.includes(next.kind) && mentions(next.a, name) > 0);
      const isOnce = (it: Node): boolean => block.list.reduce<int>((sum, s) => sum + mentions(s, it.a!.str), 0) === 2;
      const after = block.list.slice(i, end).flatMap<Node>(s => s.list.slice()).filter(it => it.pos > d.pos), at = after.findIndex(it => mentions(it.b, name) > 0);
      return isNear && (told !== undefined || (isOnce(d) && (at < 0 ? after : after.slice(0, at)).every(it => isOnce(it) || (it.b?.kind ?? K.Func) <= K.False)));
    };
    const visit = (n: Node): void => {
      if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
      const key = n.has(F.Computed | F.Method | F.Getter | F.Setter) || n.a === null || n.b === null ? null : bare(n.a), isProperty = n.kind === K.Prop || n.kind === K.Member;
      const gives = isProperty || (key?.kind === K.Ident && (n.kind === K.Decl || n.kind === K.Param || n.kind === K.AssignPat || (n.kind === K.Assign && (n.op === T.Assign || n.op >= T.AndAndEq))));
      for (const f of gives && key !== null ? endsOf(n.b!) : []) {
        const name = key!.kind === K.Num ? String(key!.num) : n.kind === K.Prop && key!.str === "__proto__" ? "" : key!.str;
        if (f !== bare(n.b!)) isMoving ? ask(f, name) : 0;
        else if (f !== n.b || key !== n.a || key!.kind !== K.Ident || name === "" || name.startsWith("#")) f.raw ||= SURELY + name;
      }
      for (const s of n.kind === K.Namespace ? n.a!.a!.list.slice() : []) {
        if (s.kind === K.Expr && s.a!.kind === K.Assign && n.list.some(it => it.str === s.a!.a!.str)) exported.push(...endsOf(s.a!.b!));
      }
      for (const s of isMoving && (n.kind === K.Block || n.kind === K.Case) ? n.list.filter(it => it.kind === K.Var && (it.op === T.Let || it.op === T.Const)) : []) {
        later.push(...s.list.filter(d => d.a!.kind === K.Ident && d.b !== null && endsOf(d.b).length > 0 && mayBeMoved(n, n.list.indexOf(s), d)));
      }
      partsOf(n).forEach(visit);
      if (isMoving && (n.kind === K.Dot || n.kind === K.Index)) later.push(...takenOutOf(bare(n.a!), n));
    };
    visit(program);
    for (const d of later) for (const f of endsOf(d.kind === K.Decl ? d.b! : d)) ask(f, d.kind === K.Decl ? d.a!.str : "");
    for (const f of exported) f.raw = SURELY;
    return classes.find(c => c.raw.startsWith(PERHAPS));
  }
}
