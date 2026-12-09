"use dough";
import { readFileSync } from "node:fs";
import { getenv } from "dough";
import { K, Node } from "./ast.ts";
import { Diag, Fn, Ins, Module, Op, whereIs } from "./ir.ts";
import { anyAt, inner } from "./left.ts";
import { Marks } from "./marks.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { GOES_BEYOND, MAY_STRAY } from "./strays.ts";
import { partsOf, takeOver } from "./sugar.ts";
import { TK, Type } from "./types.ts";

/** Around what a refusal at the border is about */
export const ABOUT = "\x01";
const MOST = 6;
/** Where it has found nothing as TypeScript */
const MISSED = ": missed";
const BEYOND = "index out of bounds";

function drop(assertion: Node, operand: Node): void {
  takeOver(assertion, operand);
  assertion.more().targs.push(...operand.targs);
  assertion.more().list2.push(...operand.list2);
}

class Lesson {
  /** Nothing has gone wrong there before. */
  isFirst = false;
  isRemedied = false;
  isTaken = false;
  readonly file: string;
  private readonly line: int;
  private readonly column: int;

  constructor(readonly text: string) {
    const parts = text.split(":"), isPlace = parts.length > 2 && Number(parts[1]) > 0 && Number(parts[2]) > 0;
    this.file = isPlace ? "/" + parts[0] : "";
    this.line = isPlace ? Number(parts[1]) | 0 : 0;
    this.column = isPlace ? Number(parts[2]) | 0 : 0;
  }

  get place(): string {
    return this.file.slice(1) + ":" + this.line + ":" + this.column;
  }

  remedy(): void {
    this.isRemedied = true;
  }

  posIn(src: string): int {
    let at = 0;
    for (let line = 1; line < this.line; line++) at = src.indexOf("\n", at) + 1;
    return at + this.column - 1;
  }
}

/** What has gone wrong as the program ran, a line each: a place and what a trap says, a name, or neither. See engine/host/guests.ts. */
export class Lessons {
  private readonly all: Lesson[];
  private readonly missed: Lesson[];

  constructor(readonly path: string) {
    const lines = readFileSync(path, "utf8").split("\n").filter(line => line !== "" && !line.startsWith("It has begun"));
    this.missed = lines.filter(line => line.endsWith(MISSED) || line.endsWith(BEYOND)).map(line => new Lesson(line));
    this.all = lines.filter(line => !line.endsWith(MISSED)).map(line => new Lesson(line));
    if (this.all.length > MOST) this.all.push(new Lesson("?"));
    for (const l of this.all) l.isFirst = l.file !== "" && this.all.find(other => other.place === l.place) === l;
  }

  /** What has been read beyond the end once may be again, and what has been asserted wrongly is not believed. */
  mark(m: Module, marks: Marks): void {
    const missed = this.missed.filter(l => m.path.endsWith(l.file)).map(l => l.posIn(m.src)), first = this.all.filter(l => l.isFirst && m.path.endsWith(l.file)), places = first.map(l => l.posIn(m.src));
    const asserted = places.filter((_, i) => !first[i].text.endsWith(BEYOND));
    const remedy = (pos: int): void => void first.at(places.indexOf(pos) >>> 0)?.remedy();
    const visit = (n: Node, holder: Node, within: string): void => {
      for (; (n.kind === K.NonNull || (n.kind === K.As && n.b !== null)) && asserted.includes(n.a!.pos); drop(n, n.a!)) remedy(n.a!.pos);
      if (n.kind === K.Decl && n.c !== null && n.b !== null && asserted.includes(n.b.pos)) (n.c = anyAt(n)), remedy(n.b.pos);
      if ((n.kind === K.Index || (n.kind === K.Ident && holder.kind === K.ArrayPat)) && missed.includes(n.pos)) marks.doubt(n, holder, within), (n.flags |= n.kind === K.Index ? MAY_STRAY | GOES_BEYOND : 0), remedy(n.pos);
      const passes = n.kind === K.As || n.kind === K.NonNull || n.kind === K.Cond, name = n.kind !== K.Func ? within : n.str || (holder.a?.str ?? "");
      for (const part of partsOf(n)) visit(part, passes ? holder : n, name);
    };
    if (missed.length + first.length > 0) visit(m.ast, m.ast, "");
  }

  isReplaced(name: string): boolean {
    return this.all.some(l => l.text === "It has been replaced: " + name);
  }

  /** As long as nothing has gone wrong, such reads are only marked. */
  get hasMissed(): boolean {
    return this.missed.length > 0 && (this.all.length > 0 || getenv("DOUGH_TAUGHT") !== undefined);
  }

  /** Whether that has been tested in vain there, or would be */
  hasFailed(m: Module, pos: i32, from: Type, to: Type, isOwner: boolean = false): boolean {
    if (this.all.length + this.missed.length === 0 || !m.isUsual) return false;
    const place = whereIs(m, pos), wantsSome = (from.has(TK.Undef) || from.has(TK.Any)) && !to.has(TK.Undef) && !to.has(TK.Any);
    return this.all.some(l => l.text === place + ": not a " + to.toString()) || (wantsSome && !isOwner && this.hasMissed && this.missed.some(l => l.place === place));
  }

  private isStillTested(l: Lesson, reach: Reach): boolean {
    const what = (ins: Ins): string => (ins.op === Op.Trap ? ins.name : ins.op === Op.Conv && ins.checked ? "not a " + ins.dst!.type.toString() : "");
    return reach.fns.some(fn => fn.module.path.endsWith(l.file) && fn.blocks.some(b => b.ins.some(ins => what(ins) !== "" && l.text.endsWith(": " + what(ins)) && whereIs(fn.module, ins.pos) === l.place)));
  }

  private callersOf(l: Lesson, reach: Reach): Diag[] {
    const below = new Set<Fn>(reach.fns.filter(fn => fn.module.path.endsWith(l.file) && fn.blocks.some(b => b.ins.some(ins => whereIs(fn.module, ins.pos) === l.place)))), found: Diag[] = [];
    const leads = (ins: Ins): boolean => reach.targets(ins).some(it => below.has(it)), isUsual = (fn: Fn): boolean => (fn.module.origin ?? fn.module).isUsual;
    for (let size = -1; size < below.size; ) {
      size = below.size;
      for (const fn of reach.fns) if (!below.has(fn) && !isUsual(fn) && fn.blocks.some(b => b.ins.some(leads))) below.add(fn);
    }
    for (const fn of reach.fns.filter(isUsual)) {
      const call = fn.blocks.find(b => b.ins.some(leads))?.ins.find(leads), origin = fn.module.origin;
      if (call !== undefined) found.push(new Diag("lesson", l.text, origin ?? fn.module, origin === null ? call.pos : fn.module.originPos, []));
    }
    return found;
  }

  /** What is still to be said. `reach` tells who calls the library. */
  complaints(p: Program, reach: Reach): Diag[] {
    const usual = [...p.modules.values()].filter(m => m.isUsual), found: Diag[] = [];
    for (const l of this.all.filter(it => !it.isTaken)) {
      const there = l.file === "" ? [] : usual.filter(m => m.path.endsWith(l.file));
      if ((l.isRemedied || (l.isFirst && there.length > 0 && l.text.includes(": not a "))) && !this.isStillTested(l, reach)) continue;
      l.isTaken = true;
      const named = usual.flatMap(m => m.ast.list.map(inner).filter(s => (s.kind === K.Var ? s.list[0].a! : s.kind === K.ClassDecl || s.kind === K.FuncDecl ? s.a! : s).str === l.text && s.kind >= K.Var && l.text !== "").map(s => new Diag("lesson", l.text, m, s.pos, [])));
      const about = l.file === "" ? named : there.length > 0 ? there.map(m => new Diag("lesson", l.text, m, l.posIn(m.src) | 0, [])) : this.callersOf(l, reach);
      const isPast = p.guest !== null && (l.file !== "" || l.text.includes(" "));
      found.push(...(about.length > 0 || isPast ? about : [new Diag("lesson", l.text, p.usual!, 0, [])]));
    }
    return found;
  }
}
