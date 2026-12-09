"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfClassIdAndAtomAtom } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { type SemaAtom } from "../../atom.ts";
import { scopeIdIsNone } from "../index.ts";
import {
  type PrivateMembers,
  PrivateMembersKind,
  PrivateName,
  type PrivateNameId,
  type PrivateReference,
  type RuntimeInput,
} from "../runtime.ts";
import {
  type ClassId,
  type ExprId,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  type Member,
  type MemberId,
  MemberKind,
  PropKeyKind,
  memberIdFrom,
} from "../../hir.ts";
import { hasRuntimeMember } from "../../hir/runtime-syntax.ts";
import { sharedSortUnstableByKey } from "../../util.ts";

function declaredMembers(node: Member, member: MemberId): PrivateMembers | null {
  switch (node.kind) {
    case MemberKind.Property:
      if ((node.flags & FLAGS_ACCESSOR) !== 0) return { kind: PrivateMembersKind.AutoAccessor, value: member };
      return { kind: PrivateMembersKind.Field, value: member };
    case MemberKind.Method:
      return { kind: PrivateMembersKind.Method, value: member };
    case MemberKind.Getter:
      return { kind: PrivateMembersKind.Accessor, getter: member, setter: null };
    case MemberKind.Setter:
      return { kind: PrivateMembersKind.Accessor, getter: null, setter: member };
    default:
      return null;
  }
}

function mergeMembers(earlier: PrivateMembers, later: PrivateMembers): PrivateMembers {
  if (earlier.kind === PrivateMembersKind.Accessor && later.kind === PrivateMembersKind.Accessor) {
    const { getter, setter } = earlier;
    const { getter: laterGetter, setter: laterSetter } = later;
    return { kind: PrivateMembersKind.Accessor, getter: getter ?? laterGetter, setter: setter ?? laterSetter };
  }
  return earlier;
}

export function computePrivateNames(input: Pinned<RuntimeInput>, references: Pinned<Vec<PrivateReference>>): void {
  const hir = input.hir;
  const names = pinned(new Vec<PrivateName>());
  const members = pinned(new Vec<[u32, u32]>());
  const ids = pinned(HashMap.default2<[ClassId, SemaAtom], PrivateNameId, typeof OfClassIdAndAtomAtom>(OfClassIdAndAtomAtom));
  for (let index = 0; index < hir.classes.length; index++) {
    const class_ = hir.classes[index];
    if (scopeIdIsNone(input.bound.classScope.room[index]) || (class_.flags & FLAGS_AMBIENT) !== 0) continue;
    const classId = index >>> 0;
    const from = class_.members.start;
    const end = (class_.members.start + class_.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const node = hir.members[member];
      const key = node.key;
      if (key.kind !== PropKeyKind.Private) continue;
      const name = key.value;
      const declared = declaredMembers(node, member);
      if (declared === null) continue;
      const isDeclarationOnly = (node.flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0;
      if (isDeclarationOnly || !hasRuntimeMember(hir, member)) continue;
      const entry = ids.entry([classId, name]);
      let id: PrivateNameId;
      if (entry.kind === EntryKind.Occupied) {
        const entry2 = entry.value;
        const id2 = entry2.rows.values.room[entry2.at];
        names.room[id2] = names.room[id2].withMembers(mergeMembers(names.room[id2].members, declared));
        id = id2;
      } else {
        const entry2 = entry.value;
        const at = entry2.rows.add(entry2.hash, entry2.key, names.length);
        const id2 = entry2.rows.values.room[at];
        names.push(new PrivateName(classId, member, declared));
        id = id2;
      }
      members.push([member, id]);
    }
  }
  sharedSortUnstableByKey<[MemberId, PrivateNameId], MemberId>(members.all(), entry => entry[0], u32Cmp);
  sharedSortUnstableByKey(references.all(), reference => reference.reference, u32Cmp);
  references.dedup((x, y) => x.reference === y.reference);
  const all = references.all();
  const tables = input.bound.runtime.tables!.privateNames;
  const vec = pinned(new Vec<[u32, u32]>());
  for (const item of all) {
    const f = (reference: PrivateReference): [ExprId, PrivateNameId] | null => {
      const classId = reference.class_;
      if (classId === null) return null;
      const k = reference.name;
      const id = ids.lookUp([classId, k]);
      if (id === undefined) return null;
      return [reference.reference, id];
    };
    const exprId = f(item);
    if (exprId === null) continue;
    vec.push(exprId);
  }
  tables.references.become(vec);
  tables.names.become(names);
  tables.members.become(members);
}
