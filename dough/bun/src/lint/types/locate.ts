"use on demand";
"use among threads";
import { query } from "../../ahead.ts";
import type { Enum, ExportSpec, ImportSpec, Member, Prop } from "../ast/decl.ts";
import type { Expr } from "../ast/expr.ts";
import { typesFollowJsdocCasts, withJsdocCasts } from "../ast/index.ts";
import type { Ident } from "../ast/name.ts";
import { nodeFile } from "../ast/node.ts";
import { type Node as WalkNode, NodeKind } from "../ast/walk.ts";
import type { File } from "../runner.ts";
import { idInProgram } from "./index.ts";
import { TsNode } from "./node.ts";
import type { TsSymbol } from "./symbol.ts";
import type { Type } from "./ty.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import { Part } from "../../sema/node.ts";

/**
 * The node to query for the handle's type. In JavaScript, TypeScript 7 treats `/** @type {T} * / (e)` as
 * `(e as T)`. The handle of `e` covers all of it, so this returns the `e as T`, and `locate`
 * returns the `e`. With an ESLint config both return the `e`, which is what typescript-eslint queries.
 */
export function locateForType(self: Ident, file: File): TsNode {
  return self.locate(file);
}

export function locationLocate(self: Location, file: File): TsNode {
  return TsNode.new(
    file,
    idInProgram(file),
    query(file, q => q.node(self)),
  );
}

/** `Locate::locateForType` */
function rowForType_AstNodeNode(self: WalkNode): Row {
  "use inline";
  const row = nodeRow(self);
  if (row.kind === RowKind.Expr) {
    const id = row.value;
    if (typesFollowJsdocCasts(nodeFileOf(self))) return { kind: RowKind.Expr, value: withJsdocCasts(nodeFileOf(self), id) };
  }
  return row;
}

/** `Locate::locateForType` */
export function rowForType<Self extends { row(): Row; fileOf(): File }>(self: Self): Row {
  const row = self.row();
  if (row.kind === RowKind.Expr) {
    const id = row.value;
    if (typesFollowJsdocCasts(self.fileOf())) return { kind: RowKind.Expr, value: withJsdocCasts(self.fileOf(), id) };
  }
  return row;
}

export function fileOf<U extends { fileOf(): File }>(it: U): File {
  return it.fileOf();
}

function nameOfLocate(self: Expr, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

function lintTypesLocateNameOfLocate(self: Member, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

function nameOfLocate2(self: Prop, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

function nameOfLocate3(self: ImportSpec, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

function nameOfLocate4(self: ExportSpec, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

function nameOfLocate5(self: Enum, file: File): TsNode {
  "use inline";
  return locationLocate(Location.withPart(self.row(), Part.Name), file);
}

/** `services.getTypeAtLocation(node.name)` */
export function nameOfTy(self: Member): Type {
  return lintTypesLocateNameOfLocate(self, fileOf(self)).getTypeAtLocation();
}

/** `services.getTypeAtLocation(node.name)` */
export function lintTypesLocateNameOfTy(self: Prop): Type {
  return nameOfLocate2(self, fileOf(self)).getTypeAtLocation();
}

/** `services.getSymbolAtLocation(node.name)` */
export function nameOfTsSymbol(self: Expr): TsSymbol | null {
  return nameOfLocate(self, fileOf(self)).getSymbolAtLocation();
}

/** `services.getSymbolAtLocation(node.name)` */
export function lintTypesLocateNameOfTsSymbol(self: ImportSpec): TsSymbol | null {
  return nameOfLocate3(self, fileOf(self)).getSymbolAtLocation();
}

/** `services.getSymbolAtLocation(node.name)` */
export function nameOfTsSymbol2(self: ExportSpec): TsSymbol | null {
  return nameOfLocate4(self, fileOf(self)).getSymbolAtLocation();
}

/** `services.getSymbolAtLocation(node.name)` */
export function nameOfTsSymbol3(self: Enum): TsSymbol | null {
  return nameOfLocate5(self, fileOf(self)).getSymbolAtLocation();
}

/** `services.esTreeNodeToTSNodeMap.get(node.name)` */
export function nameOfTsNode(self: Expr): TsNode {
  return nameOfLocate(self, fileOf(self));
}

/** `services.esTreeNodeToTSNodeMap.get(node.name)` */
export function lintTypesLocateNameOfTsNode(self: Member): TsNode {
  return lintTypesLocateNameOfLocate(self, fileOf(self));
}

/** `services.esTreeNodeToTSNodeMap.get(node.name)` */
export function nameOfTsNode2(self: Prop): TsNode {
  return nameOfLocate2(self, fileOf(self));
}

/** `services.esTreeNodeToTSNodeMap.get(node.name)` */
export function nameOfTsNode3(self: ExportSpec): TsNode {
  return nameOfLocate4(self, fileOf(self));
}

function nodeFileOf(self: WalkNode): File {
  return nodeFile(self);
}

function nodeRow(self: WalkNode): Row {
  switch (self.kind) {
    case NodeKind.File:
      return { kind: RowKind.File };
    case NodeKind.Expr:
      return self.value.row();
    case NodeKind.Stmt:
      return self.value.row();
    case NodeKind.Type:
      return self.value.row();
    case NodeKind.Pat:
      return self.value.row();
    case NodeKind.PatProp:
      return self.value.row();
    case NodeKind.PatElem:
      return self.value.row();
    case NodeKind.Func:
      return self.value.row();
    case NodeKind.Param:
      return self.value.row();
    case NodeKind.TypeParam:
      return self.value.row();
    case NodeKind.Class:
      return self.value.row();
    case NodeKind.Member:
      return self.value.row();
    case NodeKind.Prop:
      return self.value.row();
    case NodeKind.VarDecl:
      return self.value.row();
    case NodeKind.Case:
      return self.value.row();
    case NodeKind.EnumMember:
      return self.value.row();
    case NodeKind.ImportSpec:
      return self.value.row();
    case NodeKind.ExportSpec:
      return self.value.row();
    case NodeKind.TupleElem:
      return self.value.row();
  }
}

function nodeLocateForType(self: WalkNode, file: File): TsNode {
  "use inline";
  return locationLocate(Location.from(rowForType_AstNodeNode(self)), file);
}

/** `services.getTypeAtLocation(node)` */
export function nodeTy(self: WalkNode): Type {
  return nodeLocateForType(self, nodeFile(self)).getTypeAtLocation();
}
