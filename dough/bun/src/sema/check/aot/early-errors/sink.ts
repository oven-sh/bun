"use on demand";
"use among threads";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { earlyErrorClass } from "./syntax-class.ts";
import { hasParseDiagnostics } from "../../errors-type-nodes.ts";
import type { Checker } from "../../flow.ts";
import { checkerHir } from "../../index.ts";
import { type Arg, type Reported, error, errorAt } from "../../sink.ts";
import { skipTrivia, startOfTokenBefore } from "../../spans.ts";
import type { FileInInArena, Node } from "../../../node.ts";
import type { FileId } from "../../../program.ts";

export function earlyErrorAt(self: Checker, at: [FileId, u32, u32], code: u32, args: Lasting<Arg[]>): Pinned<Reported> {
  "use cold";
  return errorWithClass(self, at, code, args, DiagnosticClass.EarlyError);
}

export function earlyGrammarErrorAt(self: Checker, at: [FileId, u32, u32], code: u32, args: Lasting<Arg[]>): boolean {
  if (hasParseDiagnostics(checkerHir(self, at[0]))) return false;
  earlyErrorAt(self, at, code, args);
  return true;
}

export function earlyErrorOnNode<U>(
  self: Checker,
  file: FileId,
  node: U,
  code: u32,
  args: Lasting<Arg[]>,
  toNode: (bindDecl: U, file: Pinned<FileInInArena>) => Node,
): Pinned<Reported> {
  "use cold";
  const class_ = earlyErrorClass(self, file, checkerHir(self, file).node<U>(node, toNode));
  const reported = error<U>(self, file, node, code, args, toNode);
  reported.class_ = class_;
  return reported;
}

export function earlyGrammarErrorOnNode<U>(
  self: Checker,
  file: FileId,
  node: U,
  code: u32,
  args: Lasting<Arg[]>,
  toNode: (bindDecl: U, file: Pinned<FileInInArena>) => Node,
): boolean {
  const isReported = !hasParseDiagnostics(checkerHir(self, file));
  if (isReported) earlyErrorOnNode<U>(self, file, node, code, args, toNode);
  return isReported;
}

export function earlyGrammarErrorOnTokenBefore(self: Checker, file: FileId, position: u32, token: Bytes, code: u32): boolean {
  const start = startOfTokenBefore(cowDeref_U8s(checkerHir(self, file).text), position, token);
  return start !== null && earlyGrammarErrorAt(self, [file, start, (start + (token.length >>> 0)) >>> 0], code, []);
}

export function earlyGrammarErrorOnTokenAfter(self: Checker, file: FileId, end: u32, token: u8, code: u32): boolean {
  const text = checkerHir(self, file).text;
  const start = skipTrivia(cowDeref_U8s(text), end) >>> 0;
  const all = cowDeref_U8s(text);
  return start < all.length && all[start] === token && earlyGrammarErrorAt(self, [file, start, (start + 1) >>> 0], code, []);
}

export function errorWithClass(
  self: Checker,
  at: [FileId, u32, u32],
  code: u32,
  args: Lasting<Arg[]>,
  class_: DiagnosticClass,
): Pinned<Reported> {
  "use inline";
  const reported = errorAt(self, at, code, args);
  reported.class_ = class_;
  return reported;
}
