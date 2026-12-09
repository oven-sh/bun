"use dough";
// Where in a text that it runs as it is written Bun's engine says that something happens
import { ch } from "dough";
import { F, K, Node, T } from "../compiler/ast.ts";
import { Op } from "./index.ts";

type Text = Readonly<Uint8Array>;

/** Where the next token starts */
export function pastBlanks(text: Text, from: i32): i32 {
  let at = from;
  for (;;) {
    while (at < text.length && text[at] <= 32) at++;
    if (at + 1 >= text.length || text[at] !== ch("/") || (text[at + 1] !== ch("*") && text[at + 1] !== ch("/"))) return at;
    const isLine = text[at + 1] === ch("/");
    for (at += 2; at + 1 < text.length && (isLine ? text[at] !== 10 : text[at] !== ch("*") || text[at + 1] !== ch("/")); ) at++;
    at += isLine ? 1 : 2;
  }
}

/** With the parentheses around it. What follows is no `)`. */
export function endBeforeOperator(n: Node, text: Text): i32 {
  let end = n.end;
  for (let at = pastBlanks(text, end); at < text.length && text[at] === ch(")"); at = pastBlanks(text, end)) end = at + 1;
  return end;
}

/** With the parentheses around it. What precedes is no `(`. */
export function startAfterOperator(n: Node, text: Text): i32 {
  let start = n.pos;
  for (let at = start - 1; n.has(F.Paren) && at >= 0 && (text[at] <= 32 || text[at] === ch("(")); at--) if (text[at] > 32) start = at;
  return start;
}

/** Of `n`, which is a call of `operand`, a member of it, or an assignment to that */
export function spotAfter(operand: Node, n: Node, text: Text): i32 {
  if (n.kind === K.Tagged) return n.b!.pos;
  const end = endBeforeOperator(operand, text), next = pastBlanks(text, end);
  const isOptional = next + 1 < text.length && text[next] === ch("?") && text[next + 1] === ch(".");
  if (n.kind === K.Call || n.kind === K.New) return isOptional ? next + 2 : end;
  const after = isOptional ? pastBlanks(text, next + 2) : next;
  return after < text.length && text[after] === ch("[") ? after : next;
}

/** After the first character of the operator */
export function spotOfAssignment(n: Node, text: Text): i32 {
  return pastBlanks(text, endBeforeOperator(n.a!, text)) + 1;
}

export function spotOfUpdate(n: Node, text: Text): i32 {
  return n.has(F.Prefix) ? n.pos + 2 : endBeforeOperator(n.a!, text);
}

/** At `in` or `of` */
export function spotOfLoop(n: Node, text: Text): i32 {
  const last = n.a!.kind === K.Var ? n.a!.list[0] : null;
  return pastBlanks(text, endBeforeOperator(last?.b ?? last?.a ?? n.a!, text));
}

const isBinary = (n: Node): boolean => n.kind === K.Binary || n.kind === K.Logical;
const isUnary = (n: Node): boolean => n.kind === K.Unary || n.kind === K.Await || (n.kind === K.Update && n.has(F.Prefix));

/** Operators that follow each other are all where the first of them is, or its operand. */
export function noteChain(first: Node, starts: Map<Node, i32>): void {
  if (starts.has(first) || (!isBinary(first) && !isUnary(first))) return;
  for (const left = [first]; left.length > 0; ) {
    const n = left.pop()!;
    starts.set(n, first.pos);
    for (const part of [n.a, n.b]) {
      if (part !== null && !part.has(F.Paren) && (isBinary(first) ? isBinary(part) : isUnary(part))) left.push(part);
    }
  }
}

const isSum = (n: Node): boolean => n.kind === K.Binary && n.op === T.Plus;

function isText(n: Node): boolean {
  for (const left = [n]; left.length > 0; ) {
    const e = left.pop()!;
    if (e.kind === K.Str || (e.kind === K.Unary && e.op === T.Typeof)) return true;
    if (isSum(e)) left.push(e.a!, e.b!);
  }
  return false;
}

/** Which of the operators down the left side, from the outermost, are no part of a concatenation that is done in one go */
export function noteJoined(first: Node, isAdded: boolean, joined: Set<Node>): void {
  const spine: Node[] = [];
  for (let e = first; isSum(e); e = e.a!) spine.push(e);
  let texts = spine.length > 0 && isText(spine[spine.length - 1].a!) ? spine.length : 0;
  for (let i = spine.length - 1; texts === 0 && i >= 0; i--) if (isText(spine[i].b!)) texts = i + 1;
  if (texts > 1 || isAdded) for (let i = 0; i < texts; i++) joined.add(spine[i]);
}

/** It is worked out as the text is read. */
export function isReckoned(n: Node): boolean {
  if (n.kind === K.Unary) return (n.op === T.Minus || n.op === T.Plus || n.op === T.Tilde) && isReckoned(n.a!);
  let e = n;
  for (; e.kind === K.Binary; e = e.a!) if (e.op > T.Caret || !isReckoned(e.b!)) return false;
  return e.kind === K.Num || (e.kind === K.Unary && isReckoned(e));
}

function findUnsaid(): Uint8Array {
  const all = new Uint8Array(256);
  const range = (first: Op, last: Op): void => void all.fill(1, first, last + 1);
  range(Op.Add, Op.BitNot), range(Op.ToNumber, Op.ToObject), range(Op.Lt, Op.Ne), range(Op.JLt, Op.JNe), range(Op.JLtI, Op.JNGeI);
  range(Op.JInstanceOf, Op.JNotAnd), range(Op.GetElem, Op.InitKeyed), range(Op.IterClose, Op.IterCloseQuietly);
  range(Op.Resolve, Op.Resolve), range(Op.GetResolved, Op.SetVar), range(Op.GetGlobal, Op.HasGlobal);
  for (const op of [Op.InstanceOf, Op.GetLength, Op.NewClass, Op.ForInNext, Op.IterNext, Op.PatternIter, Op.IterStep, Op.DerivedResult]) all[op] = 1;
  for (const op of [Op.GetMethod, Op.DisposeMethod, Op.AddDisposable, Op.ImportCall, Op.Fulfil, Op.GetSuperProp, Op.RestAt, Op.ArgumentAt]) all[op] = 1;
  return all;
}

let unsaid: Uint8Array | null = null;

/** It may run code of the program without having said where it is. */
export function keepsPlaceToItself(op: Op): boolean {
  return (unsaid ??= findUnsaid())[op] !== 0;
}
