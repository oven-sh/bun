"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import {
  type BoundInGrowable,
  FnOwnerKind,
  type MemberOwner,
  MemberOwnerKind,
  type ScopeId,
  ScopeKindTag,
  scopeIdIsSome,
} from "../index.ts";
import { hasBit, insertBit } from "./bits.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "../../fold/children.ts";
import { type DecoratorOwner, DecoratorOwnerKind, type ExprId, FLAGS_AMBIENT, FnBodyKind, type MemberId, PropKeyKind } from "../../hir.ts";
import { hasRuntimeMember } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";

export class TypeOnlyCode implements Value {
  constructor(
    readonly scopes: Pinned<Vec<u64>>,
    readonly codeOfDroppedMembers: Pinned<Vec<u64>>,
  ) {}

  static new(hir: Pinned<FileInInArena>, bound: BoundInGrowable): TypeOnlyCode {
    "use inline";
    return new TypeOnlyCode(computeTypeScopes(hir, bound), computeCodeOfDroppedMembers(hir, bound));
  }

  hasScope(scope: ScopeId): boolean {
    return hasBit(this.scopes.all(), scope);
  }

  hasExpr(e: ExprId, scope: ScopeId): boolean {
    "use inline";
    return this.hasScope(scope) || hasBit(this.codeOfDroppedMembers.all(), e);
  }
}

function computeTypeScopes(hir: Pinned<FileInInArena>, bound: BoundInGrowable): Vec<u64> {
  const typeScopes = pinned(new Vec<u64>());
  const all = bound.scopes.all();
  for (let index = 0; index < all.length; index++) {
    const scope = all[index];
    const kind = scope.kind;
    let isTypeScope: boolean;
    switch (kind.kind) {
      case ScopeKindTag.Fn: {
        const f = kind.value;
        if (hir.fns[f].body.kind === FnBodyKind.None) isTypeScope = true;
        else isTypeScope = false;
        break;
      }
      case ScopeKindTag.Module: {
        const m = kind.value;
        const list = hir.modules;
        isTypeScope = ((list !== null ? list.all() : [])[m].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
        break;
      }
      case ScopeKindTag.Class: {
        const c = kind.value;
        isTypeScope = (hir.classes[c].flags & FLAGS_AMBIENT) !== 0;
        break;
      }
      case ScopeKindTag.Enum: {
        const e = kind.value;
        const list = hir.enums;
        isTypeScope = ((list !== null ? list.all() : [])[e].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT;
        break;
      }
      case ScopeKindTag.Interface:
      case ScopeKindTag.TypeAlias:
      case ScopeKindTag.TypeParams:
      case ScopeKindTag.TypeParamList:
      case ScopeKindTag.ReturnType:
      case ScopeKindTag.Extends:
      case ScopeKindTag.InferConstraint:
      case ScopeKindTag.PropertyType:
        isTypeScope = true;
        break;
      default:
        isTypeScope = false;
    }
    if (isTypeScope || (scopeIdIsSome(scope.parent) && hasBit(typeScopes.all(), scope.parent))) insertBit(typeScopes, index);
  }
  return typeScopes.moved();
}

function computeCodeOfDroppedMembers(hir: Pinned<FileInInArena>, bound: BoundInGrowable): Vec<u64> {
  const stack = pinned(new Vec<TreeNode>());
  const all = hir.members;
  for (let index = 0; index < all.length; index++) {
    const member = all[index];
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const key2 = key.value;
      if (!hasEvaluatedKey(hir, bound.memberOwner.room[index], index >>> 0)) stack.push({ kind: TreeNodeTag.Expr, value: key2 });
    }
  }
  const list = hir.decorators;
  const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, decorator] of decoratorOwners) {
    let member: MemberId;
    switch (owner.kind) {
      case DecoratorOwnerKind.Class:
        continue;
      case DecoratorOwnerKind.Member:
        member = owner.value;
        break;
      case DecoratorOwnerKind.Param: {
        const parameter = owner.value;
        const at = bound.paramFn.room[parameter];
        const function_ = at < bound.fns.length ? bound.fns.room[at] : null;
        const fnOwner = function_ !== null ? function_.owner : null;
        if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) member = fnOwner.value;
        else continue;
        break;
      }
    }
    if (!hasRuntimeMember(hir, member)) stack.push({ kind: TreeNodeTag.Expr, value: decorator });
  }
  const code = pinned(new Vec<u64>());
  while (stack.length > 0) {
    const node = stack.pop();
    const isNew = node.kind !== TreeNodeTag.Expr || insertBit(code, node.value);
    if (isNew) pushChildren(hir, node, stack);
  }
  return code.moved();
}

function hasEvaluatedKey(hir: Pinned<FileInInArena>, owner: MemberOwner, member: MemberId): boolean {
  "use inline";
  switch (owner.kind) {
    case MemberOwnerKind.None:
      return true;
    case MemberOwnerKind.Interface:
    case MemberOwnerKind.TypeLiteral:
      return false;
    case MemberOwnerKind.Class:
      return hasRuntimeMember(hir, member);
  }
}
