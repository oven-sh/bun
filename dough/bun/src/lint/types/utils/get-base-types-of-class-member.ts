"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { query } from "../../../ahead.ts";
import type { Member } from "../../ast/decl.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import { TsNode } from "../node.ts";
import type { Type } from "../ty.ts";
import { Kind } from "../../../sema/node.ts";

/** An item of `getBaseTypesOfClassMember`'s result. */
class BaseTypeOfClassMember implements Value {
  constructor(
    /** The member's type in `baseType`. */
    readonly baseMemberType: Type,
  ) {}
}

/**
 * `getBaseTypesOfClassMember(services, memberNode)`: for a class member, the member with the same name in each type
 * the class extends or implements.
 */
export function getBaseTypesOfClassMember(memberNode: Member): Vec<BaseTypeOfClassMember> {
  const found = pinned(new Vec<BaseTypeOfClassMember>(64));
  const parent = memberNode.parent();
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    if (class_.extends() === null && class_.implements().isEmpty(TypeNode)) return found.moved();
  }
  const memberTsNode = memberNode.tsNode();
  const name = memberTsNode.getName();
  const memberSymbol = name !== null ? name.getSymbolAtLocation() : null;
  if (memberSymbol === null) return found.moved();
  const classNode = memberTsNode.parent();
  if (classNode === null) return found.moved();
  // The heritage clauses are consecutive and come before the members.
  const children = query(classNode.file, q => q.nodeChildren(classNode.raw));
  let skips = true;
  for (const item of children) {
    const clauseNode = TsNode.new(classNode.file, classNode.raw.file, item);
    if (skips && clauseNode.kind() !== Kind.HeritageClause) continue;
    skips = false;
    if (clauseNode.kind() !== Kind.HeritageClause) break;
    const children2 = query(clauseNode.file, q => q.nodeChildren(clauseNode.raw));
    for (const item of children2) {
      const baseTypeNode = TsNode.new(clauseNode.file, clauseNode.raw.file, item);
      const baseType = baseTypeNode.getTypeAtLocation();
      const baseMemberSymbol = baseType.getProperty(memberSymbol.getName());
      if (baseMemberSymbol === null) continue;
      const baseMemberType = baseMemberSymbol.getTypeAtLocationTsNode(memberTsNode);
      clauseNode.token();
      found.push(new BaseTypeOfClassMember(baseMemberType));
    }
  }
  return found.moved();
}
