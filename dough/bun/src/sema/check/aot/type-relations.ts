"use on demand";
"use among threads";
import { subarray } from "dough";
import { type Decl, DeclKind, symbolIdSome } from "../../bind/index.ts";
import { FunctionRef } from "./answers.ts";
import type { Queries } from "./inferred-from-use.ts";
import { files } from "./queries.ts";
import { sigDecl } from "../decl.ts";
import { checkerBound, checkerHir } from "../index.ts";
import { type FnId, fnIdSome, hasBody } from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";
import type { FileId, Sym } from "../../program.ts";
import type { SigId } from "../../types.ts";
import { listDeref } from "../../util.ts";

function functionOfDeclaration(hir: Pinned<FileInInArena>, declaration: Decl): FnId | null {
  if (declaration.kind === DeclKind.Fn) return declaration.value;
  if (declaration.kind === DeclKind.Member) {
    const member = declaration.value;
    return fnIdSome(hir.members[member].func);
  }
  return null;
}

function signatureDeclaration(self: Pinned<Queries>, signature: SigId): FunctionRef | null {
  "use inline";
  const decl = sigDecl(self.c, signature);
  if (decl === null) return null;
  const [file, function_] = decl;
  return new FunctionRef(file, function_);
}

function symbolOfFunction(self: Pinned<Queries>, function_: FunctionRef): Sym | null {
  const hir = checkerHir(self.c, function_.file);
  const bound = checkerBound(self.c, function_.file);
  const symbol2 = symbolIdSome(bound.symbolOfFunction(hir, function_.function_));
  if (symbol2 === null) return null;
  return files(self).sym(function_.file, symbol2);
}

export function firstOverload(self: Pinned<Queries>, signatures: Lasting<SigId[]>): FunctionRef | null {
  if (signatures.length === 0) return null;
  const first = signatures[0];
  const others = subarray(signatures, 1);
  const firstSignatureDeclaration = signatureDeclaration(self, first);
  if (firstSignatureDeclaration === null) return null;
  const symbol2 = symbolOfFunction(self, firstSignatureDeclaration);
  if (symbol2 === null) return null;
  const hasOneSymbol = others.every(x => {
    const other = signatureDeclaration(self, x);
    const sym = other !== null ? symbolOfFunction(self, other) : null;
    return sym !== null && sym.equals(symbol2);
  });
  return hasOneSymbol ? firstSignatureDeclaration : null;
}

export function declarationOfSignatures(self: Pinned<Queries>, signatures: Lasting<SigId[]>): FunctionRef | null {
  if (signatures.length === 1) {
    const signature = signatures[0];
    return signatureDeclaration(self, signature);
  }
  return firstOverload(self, signatures);
}

export function overloadImplementation(self: Pinned<Queries>, overload: FunctionRef): FunctionRef | null {
  if (hasBody(checkerHir(self.c, overload.file).fns[overload.function_])) return null;
  const symbol2 = symbolOfFunction(self, overload);
  if (symbol2 === null) return null;
  const declarations = files(self).declsOf(symbol2);
  let left: Lasting<[FileId, Decl][]> = listDeref(declarations);
  let implementation: FunctionRef | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const f = ([file, declaration]: [FileId, Decl]): FunctionRef | null => {
      const hir = checkerHir(self.c, file);
      const function_ = functionOfDeclaration(hir, declaration);
      if (function_ === null) return null;
      return hasBody(hir.fns[function_]) ? new FunctionRef(file, function_) : null;
    };
    const functionRef = f(left2[0]);
    if (functionRef === null) continue;
    implementation = functionRef;
    break;
  }
  if (implementation === null) return null;
  let functionRef: FunctionRef | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const f = ([file, declaration]: [FileId, Decl]): FunctionRef | null => {
      const hir = checkerHir(self.c, file);
      const function_ = functionOfDeclaration(hir, declaration);
      if (function_ === null) return null;
      return hasBody(hir.fns[function_]) ? new FunctionRef(file, function_) : null;
    };
    const f2 = f(left2[0]);
    if (f2 === null) continue;
    functionRef = f2;
    break;
  }
  return functionRef === null ? implementation : null;
}
