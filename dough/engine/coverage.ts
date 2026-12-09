"use dough";
// How often each part of a text has run. Counters are put into the tree before it is analyzed.
import { stackGuard } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import type { Text } from "../compiler/text.ts";
import { unlabeled, unwrapExport } from "./index.ts";
import type { FuncInfo } from "./index.ts";

export const covering = { isOn: false };

/** It includes the blocks in it. */
export class CountedRange {
  count: number = 0;

  constructor(
    readonly start: i32,
    readonly end: i32,
    readonly isInHeadOfLoop: boolean,
  ) {}
}

export class Covered {
  constructor(
    /** It counts the calls. */
    readonly block: i32,
    /** The block of the function around, or of the whole text */
    readonly around: i32,
    readonly isStaticBlock: boolean,
  ) {}
}

export class Coverage {
  readonly blocks: CountedRange[] = [];
  /** By the position of the node */
  readonly functions = new Map<i32, Covered>();
  private readonly numbers = new Map<string, i32>();

  block(start: i32, end: i32, kind: string = ""): i32 {
    const key = kind + start + " " + end;
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    this.numbers.set(key, this.blocks.length);
    return this.blocks.push(new CountedRange(start, end, kind === "head")) - 1;
  }
}

function branches(n: Node): boolean {
  return n.kind === K.Return || n.kind === K.If || (n.kind >= K.For && n.kind <= K.Switch) || n.kind === K.Block || n.kind === K.With;
}

function isCode(n: Node): boolean {
  return n.kind < K.TypeAlias || n.kind === K.Enum || n.kind === K.EnumMember || n.kind === K.Namespace;
}

class Counting {
  /** The statement may be left in the middle. */
  private suspends = false;
  private isInTestOfCase = false;

  constructor(
    private readonly coverage: Coverage,
    private readonly text: Text,
    private around: i32,
  ) {}

  private counter(block: i32, pos: i32): Node {
    const n = new Node(K.Debugger, pos);
    n.end = pos;
    n.aux = block;
    return n;
  }

  /** The end of `n` with the parentheses around it, if an operator follows */
  private endOf(n: Node): i32 {
    const bytes = this.text.bytes;
    let end = n.end;
    for (let at = end; at < bytes.length; at++) {
      const c = bytes[at], next = at + 1 < bytes.length ? bytes[at + 1] : 0;
      if (c === 41) end = at + 1;
      else if (c === 47 && next === 47) while (at + 1 < bytes.length && bytes[at + 1] !== 10) at++;
      else if (c === 47 && next === 42) for (at += 3; at < bytes.length && (bytes[at] !== 47 || bytes[at - 1] !== 42); ) at++;
      else if (c > 32) break;
    }
    return end;
  }

  private expression(n: Node, start: i32, end: i32, kind: string = ""): Node {
    const both = new Node(K.Seq, n.pos);
    both.end = n.end;
    both.list.push(this.counter(this.coverage.block(start, end, kind), n.pos), n);
    this.walk(n);
    return both;
  }

  private statement(n: Node, start: i32): Node {
    const counter = this.counter(this.coverage.block(start, n.end), n.pos);
    if (n.kind === K.Block) this.statements(n.list, n.end);
    else this.walk(n);
    const block = n.kind === K.Block ? n : new Node(K.Block, n.pos);
    if (block !== n) block.list.push(n);
    block.end = n.end;
    block.list.unshift(counter);
    return block;
  }

  private statements(list: Node[], end: i32): void {
    const last = list.findLastIndex(s => s.kind !== K.Empty && unwrapExport(s).kind !== K.FuncDecl && isCode(s));
    const all = list.splice(0);
    for (let i = 0; i < all.length; i++) {
      this.suspends = false;
      this.walk(all[i]);
      list.push(all[i]);
      const s = all[i];
      if (i < last && (this.suspends || branches(unlabeled(s)))) list.push(this.counter(this.coverage.block(s.end, end), s.end));
    }
  }

  /** After the directives */
  private begin(list: Node[], block: i32, pos: i32): void {
    const first = list.findIndex(s => s.kind !== K.Expr || s.a!.kind !== K.Str);
    list.splice(first < 0 ? list.length : first, 0, this.counter(block, pos));
  }

  whole(list: Node[], end: i32): void {
    this.statements(list, end);
    this.begin(list, this.around, 0);
  }

  body(n: Node): void {
    for (const p of n.list) this.walk(p);
    if (n.has(F.ExprBody)) return this.walk(n.a);
    this.statements(n.a!.list, n.end - 1);
    if (n.has(F.Star)) this.begin(n.a!.list, this.coverage.block(n.a!.pos, n.end), n.a!.pos);
  }

  private function(n: Node, start: i32, isStaticBlock: boolean): void {
    const { around, suspends, isInTestOfCase } = this;
    this.isInTestOfCase = false;
    this.around = this.coverage.block(start, n.end, "function");
    this.coverage.functions.set(n.pos, new Covered(this.around, around, isStaticBlock));
    if (n.a !== null) this.body(n);
    this.around = around;
    this.suspends = suspends;
    this.isInTestOfCase = isInTestOfCase;
  }

  private chain(n: Node): void {
    for (let e = n.a; e !== null && (e.kind === K.Dot || e.kind === K.Index || e.kind === K.Call || e.kind === K.NonNull); e = e.a) {
      if (e.has(F.Optional)) e.aux = this.isInTestOfCase ? -1 : this.coverage.block(this.endOf(e.a!), n.end);
    }
    this.walk(n.a);
  }

  private loop(n: Node): void {
    if (n.kind === K.DoWhile) n.a = this.expression(n.a!, n.d!.end, n.end);
    else if (n.kind === K.While) n.a = this.expression(n.a!, n.a!.pos, n.a!.end, "head");
    else this.walk(n.a);
    if (n.kind !== K.For) this.walk(n.b);
    else if (n.b !== null) n.b = this.expression(n.b, n.b.pos, n.b.end, "head");
    if (n.c !== null) n.c = this.expression(n.c, n.c.pos, n.c.end, "head");
    n.d = this.statement(n.d!, n.d!.pos);
    if (n.kind === K.ForIn || n.kind === K.ForOf) n.d!.list.unshift(this.counter(this.coverage.block(n.a!.pos, n.a!.end, "head"), n.d!.pos));
  }

  private member(n: Node): void {
    this.walk(n.a);
    for (const each of n.list) this.walk(each);
    if (n.b === null || n.has(F.Method | F.Getter | F.Setter | F.Ctor | F.Static)) this.walk(n.b);
    else n.b = this.expression(n.b, n.pos, this.endOf(n.b));
  }

  private walk(n: Node | null): void {
    stackGuard();
    if (n === null || !isCode(n) || n.has(F.Declare)) return;
    if (n.kind === K.Func) return this.function(n, n.pos, false);
    if (n.kind === K.StaticBlock) return this.function(n.b!, n.pos, true);
    if (n.kind === K.Member) return this.member(n);
    if (n.kind === K.OptChain) return this.chain(n);
    if (n.kind === K.Block) return this.statements(n.list, n.end);
    if (n.kind >= K.For && n.kind <= K.DoWhile) return this.loop(n);
    if (n.kind === K.Case) this.isInTestOfCase = true;
    this.walk(n.a);
    if (n.kind === K.Case) this.isInTestOfCase = false;
    if (n.kind === K.Logical) {
      n.b = this.expression(n.b!, this.endOf(n.a!), n.end);
    } else if (n.kind === K.Cond) {
      const middle = this.endOf(n.b!);
      n.b = this.expression(n.b!, n.b!.pos - 1, middle);
      n.c = this.expression(n.c!, middle, n.end);
    } else if (n.kind === K.AssignPat || (n.kind === K.Param && n.b !== null) || (n.kind === K.Assign && n.op >= T.AndAndEq)) {
      n.b = this.expression(n.b!, n.b!.pos - 1, n.end);
    } else if (n.kind === K.If) {
      n.b = this.statement(n.b!, n.b!.pos);
      if (n.c !== null) n.c = this.statement(n.c, n.b.end);
    } else if (n.kind === K.Try) {
      this.walk(n.b);
      if (n.c !== null) n.c = this.statement(n.c, n.a!.end);
      if (n.d !== null) n.d = this.statement(n.d!, (n.c ?? n.a!).end);
    } else if (n.kind === K.Case) {
      this.statements(n.list, n.end);
      n.list.unshift(this.counter(this.coverage.block(n.pos, n.end), n.pos));
    } else {
      for (const each of [n.b, n.c, n.d]) this.walk(each);
      for (const each of n.list) this.walk(each);
      this.suspends ||= n.kind === K.Yield || n.kind === K.Await;
    }
  }
}

/** `isWrapped`: it consists of a function that has the text as its body. */
export function coverProgram(f: FuncInfo, isWrapped: boolean): void {
  const { source, text } = f.origin;
  if (source.isInternal || source.isTwin) return;
  const coverage = (source.coverage ??= new Coverage());
  const counting = new Counting(coverage, text, coverage.block(0, source.length, "whole"));
  counting.whole(isWrapped ? f.node.list[0].a!.a!.list : f.node.list, source.length);
}

export function coverBody(f: FuncInfo, coverage: Coverage): void {
  new Counting(coverage, f.origin.text, coverage.functions.get(f.node.pos)?.block ?? 0).body(f.node);
}

/** What `n` is without its counter, or null */
export function counted(n: Node): Node | null {
  return n.kind === K.Seq && n.list[0].kind === K.Debugger ? n.list[1] : null;
}
