"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { int, u64 } from "dough";
import { type ExprId, type TypeNodeId, exprIdCmp, typeNodeIdCmp } from "../../hir.ts";
import { type FileId, type Sym, fileIdCmp, symCmp } from "../../program.ts";

export type TypeIdentity = [u64, u64];

export function objectOriginCmp(self: ObjectOrigin, other: ObjectOrigin): int {
  if (self.kind === ObjectOriginKind.Symbol && other.kind === ObjectOriginKind.Symbol) {
    const self0 = self.value;
    const arg10 = other.value;
    return symCmp(self0, arg10);
  }
  if (self.kind === ObjectOriginKind.TypeLiteral && other.kind === ObjectOriginKind.TypeLiteral) {
    const { file: self0, node: self1 } = self;
    const { file: arg10, node: arg11 } = other;
    const cmp = fileIdCmp(self0, arg10);
    if (cmp === 0) return typeNodeIdCmp(self1, arg11);
    return cmp;
  }
  if (self.kind === ObjectOriginKind.MappedType && other.kind === ObjectOriginKind.MappedType) {
    const { file: self0, node: self1 } = self;
    const { file: arg10, node: arg11 } = other;
    const cmp = fileIdCmp(self0, arg10);
    if (cmp === 0) return typeNodeIdCmp(self1, arg11);
    return cmp;
  }
  if (self.kind === ObjectOriginKind.ObjectLiteral && other.kind === ObjectOriginKind.ObjectLiteral) {
    const { file: self0, expression: self1 } = self;
    const { file: arg10, expression: arg11 } = other;
    const cmp = fileIdCmp(self0, arg10);
    if (cmp === 0) return exprIdCmp(self1, arg11);
    return cmp;
  }
  return orderOf(self.kind, other.kind);
}

export const enum ObjectOriginKind {
  Symbol,
  TypeLiteral,
  MappedType,
  ObjectLiteral,
  Computed,
}
export type ObjectOrigin =
  | { readonly kind: ObjectOriginKind.Symbol; readonly value: Sym }
  | { readonly kind: ObjectOriginKind.TypeLiteral; readonly file: FileId; readonly node: TypeNodeId }
  | { readonly kind: ObjectOriginKind.MappedType; readonly file: FileId; readonly node: TypeNodeId }
  | { readonly kind: ObjectOriginKind.ObjectLiteral; readonly file: FileId; readonly expression: ExprId }
  | { readonly kind: ObjectOriginKind.Computed };
