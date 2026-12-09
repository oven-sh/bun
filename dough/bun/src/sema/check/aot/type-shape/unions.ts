"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { ThrownGaveUp } from "../answers.ts";
import type { Queries } from "../inferred-from-use.ts";
import { list, typeShape } from "../queries.ts";
import { ShapeKindTag, TypeShape } from "../type-shape.ts";
import { OfTypesTypeId, TYPE_ID_BOOLEAN, type TypeId, typeIdPlain } from "../../../types.ts";

const enum BooleanMembersKind {
  Absent,
  Literal,
  Both,
}
type BooleanMembers =
  | { readonly kind: BooleanMembersKind.Absent }
  | { readonly kind: BooleanMembersKind.Literal; readonly value: boolean; readonly index: usize }
  | { readonly kind: BooleanMembersKind.Both };

class FlattenedUnion implements Value {
  constructor(
    readonly members: Inline<Pinned<Vec<TypeId>>>,
    readonly seen: Inline<Pinned<HashSet<TypeId, typeof OfTypesTypeId>>>,
    public booleans: BooleanMembers,
  ) {}

  static new(): FlattenedUnion {
    "use inline";
    return new FlattenedUnion(new Vec<u32>(64), HashSet.default2(OfTypesTypeId), { kind: BooleanMembersKind.Absent });
  }

  addBooleanLiteral(this: Pinned<FlattenedUnion>, member: TypeId, value: boolean): void {
    const booleans = this.booleans;
    switch (booleans.kind) {
      case BooleanMembersKind.Absent: {
        const index = this.members.length;
        this.booleans = { kind: BooleanMembersKind.Literal, value, index } as BooleanMembers;
        this.members.push(member);
        return;
      }
      case BooleanMembersKind.Literal: {
        const { value: first, index } = booleans;
        if (first !== value) {
          this.members.room[index] = TYPE_ID_BOOLEAN;
          this.booleans = { kind: BooleanMembersKind.Both } as BooleanMembers;
          return;
        }
        return;
      }
      case BooleanMembersKind.Both:
        return;
    }
  }

  addBoolean(this: Pinned<FlattenedUnion>): void {
    const booleans = this.booleans;
    switch (booleans.kind) {
      case BooleanMembersKind.Absent:
        this.members.push(TYPE_ID_BOOLEAN);
        break;
      case BooleanMembersKind.Literal: {
        const index = booleans.index;
        this.members.room[index] = TYPE_ID_BOOLEAN;
        break;
      }
      case BooleanMembersKind.Both:
        break;
    }
    this.booleans = { kind: BooleanMembersKind.Both } as BooleanMembers;
  }
}

export function shapeOfUnion(self: Pinned<Queries>, members: Lasting<TypeId[]>): TypeShape | ThrownGaveUp {
  const flattened = pinned(FlattenedUnion.new());
  for (const member of members) {
    const result = addUnionMember(self, flattened, member);
    if (result instanceof ThrownGaveUp) return result;
  }
  if (flattened.members.length === 0) return TypeShape.undeclared({ kind: ShapeKindTag.Never });
  if (flattened.members.length === 1 && flattened.members.room[0] === TYPE_ID_BOOLEAN) {
    return TypeShape.undeclared({ kind: ShapeKindTag.Boolean });
  }
  if (flattened.members.length === 1) {
    const ty = flattened.members.room[0];
    const result = typeShape(self, ty);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  return TypeShape.undeclared({ kind: ShapeKindTag.Union, value: list<TypeId>(self, flattened.members.all()) });
}

function addUnionMember(self: Pinned<Queries>, flattened: Pinned<FlattenedUnion>, member: TypeId): true | ThrownGaveUp {
  const member2 = typeIdPlain(member);
  if (!flattened.seen.insert(member2)) return true;
  const result = typeShape(self, member2);
  if (result instanceof ThrownGaveUp) return result;
  const kind = result.kind;
  switch (kind.kind) {
    case ShapeKindTag.Never:
      break;
    case ShapeKindTag.Union: {
      const nested = kind.value;
      for (const inner of nested) {
        const unionMember = addUnionMember(self, flattened, inner);
        if (unionMember instanceof ThrownGaveUp) return unionMember;
      }
      break;
    }
    case ShapeKindTag.BooleanLiteral:
      flattened.addBooleanLiteral(member2, kind.value);
      break;
    case ShapeKindTag.Boolean:
      flattened.addBoolean();
      break;
    default:
      flattened.members.push(member2);
  }
  return true;
}
