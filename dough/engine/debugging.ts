"use dough";
// What a debugger needs: where the program can be stopped, and who is told when it gets there
import { stackGuard, weak } from "dough";
import { F, K, Node } from "../compiler/ast.ts";
import { parse, parseBody, parseEval } from "../compiler/parser.ts";
import { Syntax, Text } from "../compiler/text.ts";
import { covering, lessons, Role, Source } from "./index.ts";
import type { Closure, FuncInfo, JS, Scope } from "./index.ts";

export const enum Halt {
  Statement,
  /** The statement of that name */
  Debugger,
  Leaving,
  /** Of a block in `Coverage` */
  Count,
  /** See `lessons`. */
  Miss = 7,
}

export abstract class Debugger {
  abstract parsed(script: Script): void;
  /** `how` is a `Halt`, with what `evalContext` says above it. */
  abstract reached(fn: Closure, scope: Scope, depth: u32, how: u16, position: int): void;
  abstract thrown(value: JS, depth: u32, pc: u32): void;
}

export const debugging = { by: null as Debugger | null };

export function isDebugged(source: Source): boolean {
  return debugging.by !== null && !source.isInternal && !source.isTwin;
}

/** Its code is not what it would be otherwise. */
export function isLookedInto(source: Source): boolean {
  return isDebugged(source) || source.coverage !== null || (covering.isOn && !source.isInternal && !source.isTwin);
}

export function reached(fn: Closure, scope: Scope, depth: u32, how: u16, position: int): void {
  if (how === Halt.Count) fn.code.source.coverage!.blocks[position].count++;
  else if (how === Halt.Miss) lessons.miss(fn.code.source, position);
  else debugging.by?.reached(fn, scope, depth, how, position);
}

/** Where the program can be stopped before that statement, or -1 */
export function haltBefore(n: Node): i32 {
  if (n.kind === K.If || n.kind === K.Switch || n.kind === K.With) return n.a!.pos;
  if (n.kind === K.Var) return n.has(F.Declare) ? -1 : n.pos;
  if (n.kind === K.ExportDefault) return n.a!.kind === K.FuncDecl || n.a!.kind === K.ClassDecl || n.has(F.Declare) ? -1 : n.pos;
  const halts = n.kind === K.Expr || n.kind === K.Return || n.kind === K.Break || n.kind === K.Continue || n.kind === K.Throw;
  return halts || n.kind === K.Debugger || (n.kind >= K.For && n.kind <= K.ForOf) ? n.pos : -1;
}

/** The test of a loop */
export function testOf(n: Node): Node | null {
  return n.kind === K.For ? n.b : n.kind === K.While || n.kind === K.DoWhile ? n.a : null;
}

let lastId = 0;

export class Script {
  readonly id: int = ++lastId;
  /** In order */
  private halts: int[] | null = null;
  /** Where the blocks that are followed by `catch` begin and end */
  private readonly guarded: int[] = [];
  readonly breakpoints = new Set<int>();

  constructor(
    readonly source: Source,
    private readonly syntax: u16,
    readonly role: Role,
  ) {}

  /** The whole of it is the body of a function. */
  get isWrapped(): boolean {
    return this.role === Role.Script && (this.syntax & Syntax.Relaxed) !== 0;
  }

  private look(n: Node | null, into: int[]): void {
    stackGuard();
    if (n === null || n.kind >= K.TypeAlias && n.kind !== K.Enum && n.kind !== K.EnumMember && n.kind !== K.Namespace) return;
    into.push(haltBefore(n), testOf(n)?.pos ?? -1);
    if (n.kind === K.Func && n.a !== null) into.push(n.has(F.ExprBody) ? n.a.pos : n.end - 1);
    if (n.kind === K.Try && n.c !== null) this.guarded.push(n.a!.pos, n.a!.end);
    const isHead = n.kind >= K.For && n.kind <= K.ForOf && n.a?.kind === K.Var;
    if (isHead) for (const each of n.a!.list) this.look(each, into);
    else this.look(n.a, into);
    for (const each of [n.b, n.c, n.d]) this.look(each, into);
    for (const each of n.list) this.look(each, into);
  }

  private read(): Node {
    const text = new Text(this.source.text, this.syntax & ~Syntax.Lazy);
    if (this.isWrapped) return parseBody(text, []).list[0].a!.a!;
    return this.role === Role.Eval ? parseEval(text, false, true, true, true, false) : parse(text);
  }

  allHalts(): int[] {
    if (this.halts !== null) return this.halts.slice();
    const all: int[] = [];
    try {
      this.look(this.read(), all);
    } catch {}
    all.sort((a, b) => a - b);
    this.halts = all.filter((at, i) => at >= 0 && (i === 0 || at !== all[i - 1]));
    return this.halts.slice();
  }

  /** What is thrown there is caught in the function that begins at `start`. */
  isGuarded(start: int, position: int): boolean {
    this.allHalts();
    for (let i = 0; i < this.guarded.length; i += 2) {
      if (this.guarded[i] >= start && this.guarded[i] <= position && position <= this.guarded[i + 1]) return true;
    }
    return false;
  }
}

let scripts = weak<Script>(64);
let count = 0;

export function knownScripts(): Script[] {
  const all: Script[] = [];
  for (let i = 0; i < count; i++) {
    const script = scripts[i];
    if (script != null) all.push(script);
  }
  return all;
}

function note(script: Script): void {
  if (count === scripts.length) {
    const all = knownScripts();
    scripts = weak<Script>(2 * all.length + 64);
    count = 0;
    for (const each of all) scripts[count++] = each;
  }
  script.source.script = scripts[count++] = script;
  debugging.by?.parsed(script);
}

export function noteProgram(f: FuncInfo): void {
  const { source } = f.origin;
  if (source.script !== null || source.isInternal || source.isTwin || (f.role === Role.Eval && !isLookedInto(source))) return;
  note(new Script(source, f.origin.text.syntax, f.role));
}

const modules: Script[] = [];

/** It has no text. */
export function noteWasm(): void {
  if (debugging.by === null) return;
  const script = new Script(new Source("webassembly:///" + (modules.length + 1) + ".wasm", ""), 0, Role.Function);
  modules.push(script);
  note(script);
}
