"use on demand";
"use among threads";
import { u64, wrapU64 } from "dough";
import { u32Hash } from "../../../common/answers.ts";
import type { OfU32AndLeftOutDeclaration } from "../../../common/manuals.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { type HashSet, Iter } from "../../../model/std/collections/hash/set.ts";
import type { SymbolId } from "../../../sema/bind/index.ts";
import { type ClassId, type MemberId, type StmtId, StmtKindTag, type VarDeclId, varDeclIdFrom } from "../../../sema/hir.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import { type FileId } from "../../../sema/program.ts";

function equalsDeclaration(declaration: Declaration, declaration2: Declaration): boolean {
  switch (declaration.kind) {
    case DeclarationKind.Declarator:
      return declaration2.kind === DeclarationKind.Declarator && declaration.value === declaration2.value;
    case DeclarationKind.Class:
      return declaration2.kind === DeclarationKind.Class && declaration.value === declaration2.value;
    case DeclarationKind.Statement:
      return declaration2.kind === DeclarationKind.Statement && declaration.value === declaration2.value;
    case DeclarationKind.HeritageCheck:
      return declaration2.kind === DeclarationKind.HeritageCheck && declaration.value === declaration2.value;
    case DeclarationKind.KeyConversion:
      return declaration2.kind === DeclarationKind.KeyConversion && declaration.value === declaration2.value;
    case DeclarationKind.ObjectNeverHandedOn:
      return declaration2.kind === DeclarationKind.ObjectNeverHandedOn && declaration.value === declaration2.value;
  }
}

export function declarationEq(self: Declaration, other: Declaration): boolean {
  return equalsDeclaration(self, other);
}

export function declarationHash_10(self: Declaration, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case DeclarationKind.Declarator: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclarationKind.Class: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclarationKind.Statement: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclarationKind.HeritageCheck: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclarationKind.KeyConversion: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case DeclarationKind.ObjectNeverHandedOn: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

export const enum DeclarationKind {
  Declarator,
  Class,
  Statement,
  HeritageCheck,
  KeyConversion,
  ObjectNeverHandedOn,
}
export type Declaration =
  | { readonly kind: DeclarationKind.Declarator; readonly value: VarDeclId }
  | { readonly kind: DeclarationKind.Class; readonly value: ClassId }
  | { readonly kind: DeclarationKind.Statement; readonly value: StmtId }
  | { readonly kind: DeclarationKind.HeritageCheck; readonly value: ClassId }
  | { readonly kind: DeclarationKind.KeyConversion; readonly value: MemberId }
  | { readonly kind: DeclarationKind.ObjectNeverHandedOn; readonly value: SymbolId };

export function leftOutDeclarationsFingerprint(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  hashOfFile: (a: FileId) => u64,
): u64 {
  const iterator: Pinned<Iter<[FileId, Declaration]>> = new Iter<[FileId, Declaration]>(self.all.all(), 0);
  let sum: u64 = 0n;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const state = fxBuildHasherBuildHasher();
    state.writeU64(hashOfFile(next[0]));
    declarationHash_10(next[1], state);
    sum = wrapU64(sum + state.finish());
  }
  return sum;
}

export function leftOutDeclarationsLeaveOutDeclarator(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  declarator: VarDeclId,
): void {
  self.insert([file, { kind: DeclarationKind.Declarator, value: declarator }]);
}

export function leftOutDeclarationsLeaveOutClass(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  class_: ClassId,
): void {
  self.insert([file, { kind: DeclarationKind.Class, value: class_ }]);
}

export function leftOutDeclarationsKeepHeritageCheck(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  class_: ClassId,
): void {
  self.insert([file, { kind: DeclarationKind.HeritageCheck, value: class_ }]);
}

export function leftOutDeclarationsKeepKeyConversion(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  member: MemberId,
): void {
  self.insert([file, { kind: DeclarationKind.KeyConversion, value: member }]);
}

export function leftOutDeclarationsLeaveOutStatement(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  hir: Pinned<FileInInArena>,
  statement: StmtId,
): void {
  const kind = hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Var) {
    const declarators = kind.value;
    const from = declarators.start;
    const end = (declarators.start + declarators.len) >>> 0;
    for (let i = from; i < end; i++) {
      const value: Declaration = { kind: DeclarationKind.Declarator, value: varDeclIdFrom(i) };
      self.insert([file, value]);
    }
    return;
  }
  if (kind.kind === StmtKindTag.Class) {
    const class_ = kind.value;
    leftOutDeclarationsLeaveOutClass(self, file, class_);
    return;
  }
  self.insert([file, { kind: DeclarationKind.Statement, value: statement }]);
}

export function leftOutDeclarationsNoteObjectNeverHandedOn(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  variable: SymbolId,
): void {
  self.insert([file, { kind: DeclarationKind.ObjectNeverHandedOn, value: variable }]);
}

export function leftOutDeclarationsIsDeclaratorLeftOut(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  declarator: VarDeclId,
): boolean {
  const leftOutDeclaration: Declaration = { kind: DeclarationKind.Declarator, value: declarator };
  return self.has([file, leftOutDeclaration]);
}

export function leftOutDeclarationsIsClassLeftOut(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  class_: ClassId,
): boolean {
  const leftOutDeclaration: Declaration = { kind: DeclarationKind.Class, value: class_ };
  return self.has([file, leftOutDeclaration]);
}

export function leftOutDeclarationsIsHeritageCheckKept(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  class_: ClassId,
): boolean {
  const leftOutDeclaration: Declaration = { kind: DeclarationKind.HeritageCheck, value: class_ };
  return self.has([file, leftOutDeclaration]);
}

export function leftOutDeclarationsIsKeyConversionKept(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  member: MemberId,
): boolean {
  const leftOutDeclaration: Declaration = { kind: DeclarationKind.KeyConversion, value: member };
  return self.has([file, leftOutDeclaration]);
}

export function leftOutDeclarationsIsStatementLeftOut(
  self: Pinned<HashSet<[FileId, Declaration], typeof OfU32AndLeftOutDeclaration>>,
  file: FileId,
  statement: StmtId,
): boolean {
  const leftOutDeclaration: Declaration = { kind: DeclarationKind.Statement, value: statement };
  return self.has([file, leftOutDeclaration]);
}
