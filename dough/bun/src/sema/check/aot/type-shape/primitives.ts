"use on demand";
"use among threads";
import { ThrownU32 } from "../../../../common/records.ts";
import "../../../../model/rustc-hash.ts";
import { type SemaAtom, atomIsOwn } from "../../../atom.ts";
import { GaveUp, ThrownGaveUp } from "../answers.ts";
import type { Queries } from "../inferred-from-use.ts";
import { resolveObjectType } from "../object-members.ts";
import { ask_BoolFn, resolved, typeShape } from "../queries.ts";
import {
  PRIMITIVE_KINDS_BIGINT,
  PRIMITIVE_KINDS_BOOLEAN,
  PRIMITIVE_KINDS_NUMBER,
  PRIMITIVE_KINDS_STRING,
  PRIMITIVE_KINDS_SYMBOL,
  type PrimitiveKinds,
} from "../type-shape.ts";
import { hasRequiredPropertiesOfUnlistedClass } from "../../class-members-by-name.ts";
import { tryIsTypeRelatedTo } from "../../explain-relation.ts";
import { permissiveInstantiation } from "../../instantiate.ts";
import { Relation, isWeakType } from "../../relate.ts";
import { checkerMembers, getPropertyOfType } from "../../shape.ts";
import {
  PROP_FLAGS_OPTIONAL,
  TYPE_ID_BIGINT,
  TYPE_ID_BOOLEAN,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  type TypeId,
} from "../../../types.ts";

const PRIMITIVE_SOURCES: [
  [PrimitiveKinds, TypeId],
  [PrimitiveKinds, TypeId],
  [PrimitiveKinds, TypeId],
  [PrimitiveKinds, TypeId],
  [PrimitiveKinds, TypeId],
] = [
  [PRIMITIVE_KINDS_STRING, TYPE_ID_STRING],
  [PRIMITIVE_KINDS_NUMBER, TYPE_ID_NUMBER],
  [PRIMITIVE_KINDS_BOOLEAN, TYPE_ID_BOOLEAN],
  [PRIMITIVE_KINDS_BIGINT, TYPE_ID_BIGINT],
  [PRIMITIVE_KINDS_SYMBOL, TYPE_ID_SYMBOL],
];

const COMPUTE_ACCEPTED_PRIMITIVES_TABLE: Lasting<[u8, u32][]> = [
  PRIMITIVE_SOURCES[0],
  PRIMITIVE_SOURCES[1],
  PRIMITIVE_SOURCES[2],
  PRIMITIVE_SOURCES[3],
  PRIMITIVE_SOURCES[4],
];

export function computeAcceptedPrimitives(self: Pinned<Queries>, ty: TypeId): PrimitiveKinds | ThrownGaveUp {
  let accepted: PrimitiveKinds = 0;
  const ty2 = resolveObjectType(self, ty);
  const result = typeShape(self, ty2);
  if (result instanceof ThrownGaveUp) return result;
  if (!result.canAcceptPrimitives()) return accepted;
  // A class of many members, most of them inherited, is not listed to find that no primitive has the first of them.
  const noPrimitiveHasWhatIsRequired = COMPUTE_ACCEPTED_PRIMITIVES_TABLE.every(([, source]) => {
    return hasRequiredPropertiesOfUnlistedClass(self.c, source, ty2) === false;
  });
  if (noPrimitiveHasWhatIsRequired) return accepted;
  let possible: PrimitiveKinds = 31;
  const members = checkerMembers(self.c, ty2);
  if (members !== null) {
    for (const prop of members.resolved.shape.props) {
      if ((prop.flags & PROP_FLAGS_OPTIONAL) !== 0) continue;
      const other = primitivesWithProperty(self, prop.name);
      possible &= other;
      if (possible === 0) return accepted;
    }
  }
  const forSomeArguments = permissiveInstantiation(self.c, ty2);
  const relation = isWeakType(self.c, forSomeArguments) ? Relation.Comparable : Relation.Assignable;
  const all: Lasting<[u8, u32][]> = [
    PRIMITIVE_SOURCES[0],
    PRIMITIVE_SOURCES[1],
    PRIMITIVE_SOURCES[2],
    PRIMITIVE_SOURCES[3],
    PRIMITIVE_SOURCES[4],
  ];
  for (const [kind, source] of all) {
    if ((possible & kind) === kind) {
      const related = isRelated(self, source, forSomeArguments, relation);
      if (related instanceof ThrownGaveUp) return related;
      if (related) accepted |= kind;
    }
  }
  return accepted;
}

function primitivesWithProperty(self: Pinned<Queries>, name: SemaAtom): PrimitiveKinds {
  const known = self.kept.primitivesWithProperty.lookUp(name);
  if (known !== undefined) {
    return known;
  }
  let found: PrimitiveKinds = 0;
  for (const [kind, source] of [
    PRIMITIVE_SOURCES[0],
    PRIMITIVE_SOURCES[1],
    PRIMITIVE_SOURCES[2],
    PRIMITIVE_SOURCES[3],
    PRIMITIVE_SOURCES[4],
  ] as const) {
    if (getPropertyOfType(self.c, source, name) !== null) found |= kind;
  }
  if (!atomIsOwn(name)) self.kept.primitivesWithProperty.insert(name, found);
  return found;
}

function isRelated(self: Pinned<Queries>, source: TypeId, target: TypeId, relation: Relation): boolean | ThrownGaveUp {
  const result = ask_BoolFn(self, queries => {
    const source2 = resolved(queries, source);
    if (source2 instanceof ThrownGaveUp) return source2;
    const target2 = resolved(queries, target);
    if (target2 instanceof ThrownGaveUp) return target2;
    const isTypeRelatedTo = tryIsTypeRelatedTo(queries.c, source2, target2, relation, false);
    if (isTypeRelatedTo instanceof ThrownU32) return new ThrownGaveUp(GaveUp.Unresolved);
    return isTypeRelatedTo;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}
