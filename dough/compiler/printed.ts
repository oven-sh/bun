"use dough";
import { F, K, Node, SyntaxErr, T } from "./ast.ts";
import { isTypeOnly, parseModule, parseWrapped } from "./parser.ts";
import { partsOf } from "./sugar.ts";
import { Syntax, Text } from "./text.ts";
import { isIdContinue } from "./unicode.ts";

/** `require`, where it is known to be that */
export const REQUIRE = "%require";
const OF_WRAPPER = ["require", REQUIRE, "module", "exports", "__filename", "__dirname"];

function isAtTop(n: Node, fits: (part: Node) => boolean, enters: (part: Node) => boolean): boolean {
  return n.kind < K.TypeAlias && (fits(n) || (enters(n) && partsOf(n).some(part => isAtTop(part, fits, enters))));
}

function isName(n: Node, part: Node): boolean {
  return part === n.a && (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) && !n.has(F.Shorthand);
}

function usesWrapper(n: Node): boolean {
  return n.kind < K.TypeAlias && ((n.kind === K.Ident && OF_WRAPPER.includes(n.str)) || partsOf(n).some(part => !isName(n, part) && usesWrapper(part)));
}

/** As Bun decides it */
export function isCommonJs(program: Node): boolean {
  if (program.num !== 0) return program.num === 1;
  if (program.list.some(s => s.kind >= K.Import && s.kind <= K.ExportDecl)) return false;
  if (isAtTop(program, n => n.kind === K.Await || (n.kind === K.ForOf && n.has(F.Async)) || n.kind === K.ImportMeta, n => n.kind !== K.Func)) return false;
  if (isAtTop(program, n => n.kind === K.This, n => n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)))) return true;
  return usesWrapper(program) || isStrict(program);
}

export function isSloppy(program: Node): boolean {
  return isCommonJs(program) && !isStrict(program);
}

export function isStrict(body: Node | null): boolean {
  return (body?.kind === K.Block || body?.kind === K.Program) && body!.list.slice(0, 2).some(s => s.kind === K.Expr && s.a!.kind === K.Str && s.a!.str === "use strict");
}

function isInert(n: Node): boolean {
  if (n.kind === K.As || n.kind === K.NonNull) return isInert(n.a!);
  if (n.kind === K.Template) return n.list.length === 1;
  if (n.kind !== K.Class) return [K.Num, K.Str, K.BigInt, K.Null, K.True, K.False, K.Func, K.ImportMeta].includes(n.kind);
  const isPlain = (m: Node): boolean => m.kind === K.Member && m.list.length === 0 && !m.has(F.Computed) && (!m.has(F.Static) || m.b === null || isInert(m.b));
  return n.a === null && n.c === null && n.list.every(m => m.has(F.Declare | F.Abstract) || isPlain(m));
}

/** Bun runs such a statement of a file before the others. */
export function isMovedUp(s: Node): boolean {
  const d = s.kind === K.ExportDecl || (s.kind === K.ExportDefault && s.a!.kind === K.ClassDecl) ? s.a! : s;
  return (d.kind === K.ClassDecl || d.kind === K.ExportDefault) && !d.has(F.Declare) && isInert(d.a!);
}

export function moveUp(program: Node, src: string): void {
  raiseAll(program, src);
  const all = program.list.splice(0), first = all.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str)), rest = first < 0 ? [] : all.splice(first);
  program.list.push(...all, ...rest.filter(isMovedUp), ...rest.filter(s => !isMovedUp(s)));
}

/** What Bun may write in place of a look into this literal */
export function takenOutOf(literal: Node, look: Node): Node[] {
  if (literal.kind === K.Array) return look.kind === K.Index ? literal.list.slice() : [];
  const only = literal.kind === K.Object && literal.list.length === 1 ? literal.list[0] : null;
  return only?.kind === K.Prop && !only!.has(F.Computed | F.Method | F.Getter | F.Setter | F.Shorthand) ? [only!.b!] : [];
}

/** 2 for a number, 1 for another value, 0 if it has to be computed */
export function writtenOut(n: Node, known: Map<string, int>): int {
  const a = n.a === null || n.kind === K.Func ? 0 : writtenOut(n.a, known);
  if (n.kind === K.As || n.kind === K.NonNull) return a;
  if (n.kind === K.Ident) return known.get(n.str) ?? 0;
  if (n.kind === K.Unary) return n.op === T.Bang || n.op === T.Void || n.op === T.Typeof ? Math.min(a, 1) : a & 2;
  if (n.kind === K.Binary) return a === 2 && writtenOut(n.b!, known) === 2 && n.op !== T.In && n.op !== T.Instanceof ? (n.op <= T.Caret ? 2 : 1) : 0;
  return n.kind === K.Num ? 2 : [K.Str, K.Null, K.True, K.False].includes(n.kind) || (n.kind === K.Template && n.list.length === 1) ? 1 : 0;
}

function hasWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if ((at === 0 || !isIdContinue(text.charCodeAt(at - 1))) && (at + word.length === text.length || !isIdContinue(text.charCodeAt(at + word.length)))) return true;
  }
  return false;
}

/** Bun writes the values of the constants that begin a block in place of their names further down, where they are there before their time. */
export function raiseConstants(list: Node[], textBetween: (from: int, to: int) => string): void {
  if (!list.some(s => s.kind === K.FuncDecl || s.a?.kind === K.FuncDecl || isMovedUp(s))) return;
  const from = list[0].pos, known = new Map<string, int>([["undefined", 1], ["NaN", 2], ["Infinity", 2]]);
  let first = -1;
  for (let i = 0; i < list.length; i++) {
    const top = list[i], s = top.kind === K.ExportDecl ? top.a! : top;
    if (s.kind === K.Empty || s.kind === K.Enum || s.has(F.Declare) || isTypeOnly(top) || (s.kind === K.Expr && s.a!.kind === K.Str)) continue;
    if (s.kind !== K.Var || (s.op !== T.Const && s.list.some(d => d.b !== null && d.a!.kind === K.Ident))) return;
    const raise = (at: int, count: int): void => {
      const alone = new Node(K.Var, s.list[at].pos), exported = new Node(K.ExportDecl, alone.pos);
      [alone.op, alone.end, exported.end, exported.a] = [s.op, s.list[at + count - 1].end, s.list[at + count - 1].end, alone];
      alone.list.push(...s.list.splice(at, count));
      list.splice(first++, 0, s === top ? alone : exported);
      i++;
    };
    for (const d of s.list.slice()) {
      const kind = d.a!.kind === K.Ident && d.b !== null ? writtenOut(d.b, known) : 0, at = s.list.indexOf(d), isFirst = kind === 0 && first < 0 && d.b !== null;
      if (isFirst) first = i;
      if (isFirst && at > 0) raise(0, at);
      if (kind === 0 || (first >= 0 && hasWord(textBetween(from, d.pos), d.a!.str))) continue;
      known.set(d.a!.str, kind);
      if (first < 0) continue;
      if (s.list.length === 1) list.splice(first++, 0, list.splice(i, 1)[0]);
      else raise(at, 1);
    }
  }
}

/** As Bun prints a pattern */
export function inAscii(pattern: string): string {
  let all = "", from = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charCodeAt(i);
    if (c >= 32 && c < 127) continue;
    all += pattern.slice(from, i) + "\\u" + c.toString(16).toUpperCase().padStart(4, "0");
    from = i + 1;
  }
  return from === 0 ? pattern : all + pattern.slice(from);
}

function raiseAll(n: Node, src: string): void {
  if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
  if (n.kind === K.Regex) n.str = inAscii(n.str);
  if (n.kind === K.Block || n.kind === K.Program) raiseConstants(n.list, (from, to) => src.slice(from, to));
  for (const part of partsOf(n)) raiseAll(part, src);
}

function parseScript(text: string): Node {
  try {
    return parseModule(text, false);
  } catch (e) {
    if (!(e instanceof SyntaxErr)) throw e;
    return parseWrapped(new Text(text, Syntax.Relaxed));
  }
}

function indented(text: string): string {
  const kept: int[] = [];
  const note = (n: Node): void => {
    if (n.kind === K.Quasi) kept.push(n.pos, n.end);
    partsOf(n).forEach(note);
  };
  note(parseScript(text));
  let all = "", from = 0, k = 0;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) {
    while (k < kept.length && kept[k + 1] <= at) k += 2;
    all += text.slice(from, at + 1) + ((k < kept.length && kept[k] <= at) || text.startsWith("\n", at + 1) ? "" : "  ");
    from = at + 1;
  }
  return all + text.slice(from);
}

class Piece {
  readonly inner: Piece[] = [];
  constructor(
    readonly node: Node,
    readonly name: string,
    readonly looks: string,
    readonly start: int,
  ) {}
}

function piecesIn(n: Node, text: string, into: Piece[], holder: Node | null): void {
  const isMade = n.kind === K.Enum || n.kind === K.Namespace;
  if ((n.kind >= K.TypeAlias && !isMade) || n.has(F.Declare) || (n.kind === K.Func && n.a === null)) return;
  if (n.kind !== K.Func && n.kind !== K.Class && !isMade) return partsOf(n).forEach(part => piecesIn(part, text, into, n));
  const isMember = (holder?.kind === K.Member || holder?.kind === K.Prop) && holder!.b === n && holder!.has(F.Method | F.Getter | F.Setter | F.Ctor);
  const name = isMember ? (holder!.has(F.Computed) ? "" : holder!.a!.str) : isMade ? "" : n.str, count = isMade ? 1 : n.kind === K.Class ? -1 : n.list.filter(p => p.a!.kind !== K.This).length;
  const flags = isMade ? F.Arrow : (n.flags & (F.Arrow | F.Async | F.Star)) | (isMember ? holder!.flags & (F.Static | F.Getter | F.Setter) : 0);
  const made = new Piece(n, name, [name, count, flags].join(), !isMember ? n.pos : holder!.pos + (holder!.has(F.Static) && text.startsWith("static ", holder!.pos) ? 7 : 0));
  into.push(made);
  for (const part of partsOf(n)) piecesIn(part, text, made.inner, n);
}

/** What Bun's transpiler makes of a module, which is the text of its functions */
export class Printed {
  readonly text: string;
  private readonly places = new Map<string, [int, int]>();

  /** `isWrapped`: known to be */
  constructor(src: string, printed: string, isScript: boolean, isWrapped: boolean) {
    const program = isScript ? parseScript(src) : parseModule(src, true), ours: Piece[] = [], theirs: Piece[] = [];
    this.text = isWrapped || (!isScript && isCommonJs(program)) ? indented(printed) : printed;
    piecesIn(program, src, ours, null);
    piecesIn(parseScript(this.text), this.text, theirs, null);
    this.pair(ours, theirs);
  }

  private pair(ours: Piece[], theirs: Piece[]): void {
    const isSame = ours.length === theirs.length && ours.every((one, i) => one.looks === theirs[i].looks);
    for (const [i, one] of ours.entries()) {
      const alike = theirs.filter(other => other.looks === one.looks), isAlone = one.name !== "" && alike.length === 1 && ours.filter(other => other.looks === one.looks).length === 1;
      if (!isSame && !isAlone) continue;
      const other = isSame ? theirs[i] : alike[0];
      if (one.node.kind === K.Func || one.node.kind === K.Class) this.places.set(one.node.pos + " " + one.node.end, [other.start, other.node.end]);
      this.pair(one.inner, other.inner);
    }
  }

  placeOf(pos: number, end: number): [int, int] | undefined {
    return this.places.get(pos + " " + end);
  }
}
