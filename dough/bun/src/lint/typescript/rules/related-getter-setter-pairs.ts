"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import { optionU32AndOptionU32CmpOrd2 } from "../../../common/answers.ts";
import { type Class, type Func, KeyKindTag, Member, Param } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { collectSortedByKey2 } from "../../index.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Type } from "../../types/ty.ts";
import { getNameFromMember } from "../../utils/ts-utils/misc.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, IntoValues } from "../../../model/std/collections/hash/map.ts";
import { FLAGS_ABSTRACT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

function getValueOfAccessor(accessor: Accessor): Param {
  switch (accessor.kind) {
    case AccessorKind.Setter:
      return accessor.value;
    default:
      unreachable();
  }
}

function getValueOfAccessor_2(accessor: Accessor): Member {
  switch (accessor.kind) {
    case AccessorKind.Getter:
      return accessor.value;
    default:
      unreachable();
  }
}

/** Enforce that `get()` types should be assignable to their equivalent `set()` type. */
export class RelatedGetterSetterPairs implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("related-getter-setter-pairs", Kind.Problem)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes()
      .reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]);
  }

  static checkAccessorsPair(getter: Member, param: Param, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    const getType = getter.typeAtLocation();
    const setType = typeOfParam(param);
    if (getType.isUnresolved() || setType.isUnresolved()) return;
    if (!getType.isAssignableTo(setType)) {
      const returnType = getterType(getter);
      if (returnType !== null) cx.report(returnType, MISMATCH).drop();
    }
  }

  /**
   * tsgolint's `checkMembers`. An accessor is checked against the stored accessor of the other
   * kind with the same name, and it's only stored itself if there's no such accessor.
   */
  static checkMembers(members: List<Member>, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    const accessors = pinned(HashMap.default2<Cow<Bytes, Pinned<Buf>>, Accessor, typeof OfCowU8s>(OfCowU8s));
    for (const member of members.each(Member)) {
      let accessor: Accessor;
      if (getterType(member) !== null) {
        accessor = { kind: AccessorKind.Getter, value: member };
      } else {
        const param = setterParam(member);
        if (param !== null) accessor = { kind: AccessorKind.Setter, value: param };
        else continue;
      }
      const name = tsgolintNameOf(member);
      if (name === null) continue;
      const state = fxBuildHasherBuildHasher();
      const all = cowDeref_U8s(name);
      state.writeUsize(all.length);
      state.write(all);
      const accessorsIsSame = accessors.rows.places.find(state.finish(), i =>
        isSame(cowDeref_U8s(accessors.rows.keys.room[i]), cowDeref_U8s(name)),
      );
      const accessor2 = accessorsIsSame !== null ? accessors.rows.values.room[accessorsIsSame] : null;
      if (
        (accessor2 !== null && accessor2.kind === AccessorKind.Setter && accessor.kind === AccessorKind.Getter) ||
        (accessor2 !== null && accessor2.kind === AccessorKind.Getter && accessor.kind === AccessorKind.Setter)
      ) {
        const param =
          accessor2 !== null && accessor2.kind === AccessorKind.Setter && accessor.kind === AccessorKind.Getter
            ? getValueOfAccessor(accessor2)
            : accessor2 !== null && accessor2.kind === AccessorKind.Getter && accessor.kind === AccessorKind.Setter
              ? getValueOfAccessor(accessor)
              : unreachable();
        const getter =
          accessor2 !== null && accessor2.kind === AccessorKind.Setter && accessor.kind === AccessorKind.Getter
            ? getValueOfAccessor_2(accessor)
            : accessor2 !== null && accessor2.kind === AccessorKind.Getter && accessor.kind === AccessorKind.Setter
              ? getValueOfAccessor_2(accessor2)
              : unreachable();
        RelatedGetterSetterPairs.checkAccessorsPair(getter, param, cx);
      } else {
        accessors.insert(name, accessor);
      }
    }
  }

  static check(members: List<Member>, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    if (!members.some(Member, member => getterType(member) !== null) || !members.some(Member, member => setterParam(member) !== null))
      return;
    if (cx.base.file.language.isOxlint) {
      RelatedGetterSetterPairs.checkMembers(members, cx);
      return;
    }
    // The last getter and the last setter with a name form the pair.
    const pairs = pinned(HashMap.default2<Cow<Bytes, Pinned<Buf>>, [Member | null, Param | null], typeof OfCowU8s>(OfCowU8s));
    for (const member of members.each(Member)) {
      if (getterType(member) !== null) {
        const one = pairs.findOrInsert(getNameFromMember(member).name, [null, null]);
        pairs.rows.values.room[one] = [member, pairs.rows.values.room[one][1]];
      } else {
        const param = setterParam(member);
        if (param !== null) {
          const one = pairs.findOrInsert(getNameFromMember(member).name, [null, null]);
          pairs.rows.values.room[one] = [pairs.rows.values.room[one][0], param];
        }
      }
    }
    const startOffsets = ([member, param]: [Member | null, Param | null]): [u32 | null, u32 | null] => {
      return [member !== null ? member.span().start : null, param !== null ? param.span().start : null];
    };
    const list = pinned(
      collectSortedByKey2(
        pinned(new IntoValues<Cow<Bytes, Pinned<Buf>>, [Member | null, Param | null]>(pairs.intoIter())),
        startOffsets,
        optionU32AndOptionU32CmpOrd2,
      ),
    );
    for (const pair of list.all()) {
      if (pair[0] !== null && pair[1] !== null) {
        const getter = pair[0];
        const param = pair[1];
        RelatedGetterSetterPairs.checkAccessorsPair(getter, param, cx);
      }
    }
  }

  static new(given: Lasting<Json[]>): RelatedGetterSetterPairs {
    return new RelatedGetterSetterPairs();
  }

  onClass(class_: Class, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    RelatedGetterSetterPairs.check(class_.members(), cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      RelatedGetterSetterPairs.check(interface_.members(), cx);
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<RelatedGetterSetterPairs>>): void {
    "use inline";
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Object) {
      const members = kind.value;
      RelatedGetterSetterPairs.check(members, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISMATCH: Message = Message.new("mismatch", "`get()` type should be assignable to its equivalent `set()` type.");

/**
 * The function of a `MethodDefinition` or a `TSMethodSignature` of this `kind`. An abstract
 * accessor is a `TSAbstractMethodDefinition`, which upstream skips and tsgolint checks.
 */
function accessor(member: Member, kind: MemberKind): Func | null {
  const func =
    member.kind() === kind && ((member.flags() & FLAGS_ABSTRACT) === 0 || member.file.language.isOxlint) ? member.func() : undefined;
  if (func === undefined) return null;
  return func;
}

/** The getter's return type, if it has one. */
function getterType(member: Member): TypeNode | null {
  const func = accessor(member, MemberKind.Getter);
  if (func === null) return null;
  return func.returnType();
}

/** The setter's parameter, if it has exactly one. */
function setterParam(member: Member): Param | null {
  const func = accessor(member, MemberKind.Setter);
  if (func === null) return null;
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  const vec = pinned(new Vec<Param>());
  vec.add(all);
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
  let params: Lasting<Param[]> = vec.all();
  const left = params;
  if (left.length > 0) params = subarray(left, 1);
  if (left.length === 0) return null;
  const only = left[0];
  const left2 = params;
  if (left2.length > 0) params = subarray(left2, 1);
  return left2.length === 0 ? only : null;
}

/** `services.getTypeAtLocation(params[0])` */
function typeOfParam(param: Param): Type {
  if (param.default() !== null || param.isRest()) return param.typeAtLocation();
  return param.pat().ty();
}

/**
 * tsgolint's `GetNameFromMember`. A string, number, `bigint`, regular expression or template
 * without substitutions in brackets is named by its value, in double quotes unless that's an
 * identifier. Any other name that isn't an identifier is its source text, including quotes or
 * brackets.
 */
function tsgolintNameOf(member: Member): Cow<Bytes, Pinned<Buf>> | null {
  const key = member.key();
  if (key === null) return null;
  const file = member.file;
  const kind = key.kind;
  let name: Name;
  arm2: {
    switch (kind.kind) {
      case KeyKindTag.Ident: {
        const name = kind.value;
        return { kind: CowKind.Borrowed, value: name.bytes() };
      }
      case KeyKindTag.Private: {
        const name = kind.value;
        return { kind: CowKind.Borrowed, value: name.bytes() };
      }
      case KeyKindTag.ComputedString:
        name = kind.value;
        break;
      case KeyKindTag.ComputedNumber:
        name = kind.value;
        break;
      case KeyKindTag.Computed: {
        const e = kind.value;
        if (!e.isParenthesized()) {
          const kind = e.kind();
          if (kind.kind === ExprKindTag.BigInt) {
            const text = kind.value.bytes();
            return { kind: CowKind.Owned, value: pinned(concat(letters('"'), text, letters("n"), letters('"'))) };
          }
          if (kind.kind === ExprKindTag.Regex) {
            const text = e.text();
            return { kind: CowKind.Owned, value: pinned(concat(letters('"'), text, NOTHING, letters('"'))) };
          }
          return { kind: CowKind.Borrowed, value: slice(file, key.span(file)) };
        }
        break arm2;
      }
      case KeyKindTag.String:
      case KeyKindTag.Number:
        break arm2;
    }
    if (isIdentifier(name.bytes())) return { kind: CowKind.Borrowed, value: name.bytes() };
    const text = name.bytes();
    return { kind: CowKind.Owned, value: pinned(concat(letters('"'), text, NOTHING, letters('"'))) };
  }
  return { kind: CowKind.Borrowed, value: slice(file, key.span(file)) };
}

const enum AccessorKind {
  Getter,
  Setter,
}
type Accessor =
  { readonly kind: AccessorKind.Getter; readonly value: Member } | { readonly kind: AccessorKind.Setter; readonly value: Param };
