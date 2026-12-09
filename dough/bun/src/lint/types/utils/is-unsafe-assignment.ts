"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { TypeNode } from "../../ast/ty.ts";
import { isTypeReference } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack } from "./index.ts";
import { isTypeAnyType, isTypeUnknownType } from "./predicates.ts";

/** The result of `isUnsafeAssignment` for an unsafe assignment. */
export class UnsafeAssignment implements Value {
  constructor(
    readonly receiver: Type,
    readonly sender: Type,
  ) {}
}

/**
 * `isUnsafeAssignment(type, receiver, checker, senderNode)`: checks whether an `any` is assigned to something that
 * isn't `any`, including as a type argument, like `Set<any>` to `Set<string>`. `null` is upstream's `false`.
 *
 * `senderNode`, an `Expr` or `null`, is the assigned value. `new Map()` is safe even though it's a `Map<any, any>`.
 */
export function isUnsafeAssignment<U extends Expr | null>(ty: Type, receiver: Type, senderNode: U): UnsafeAssignment | null {
  "use inline";
  return isUnsafeAssignmentWorker(ty, receiver, senderNode, pinned(new Vec<[Type, Type]>(192)));
}

function isUnsafeAssignmentWorker(
  ty: Type,
  receiver: Type,
  senderNode: Expr | null,
  visited: Pinned<Vec<[Type, Type]>>,
): UnsafeAssignment | null {
  if (isTypeAnyType(ty)) {
    // Allow assignment of any ==> unknown.
    if (isTypeUnknownType(receiver)) return null;
    // Only a pair of type references is compared further, so no other pair needs to be remembered. tsgolint skips a
    // deferred one, which is what an alias of a tuple, an array or an instantiation is: `type A = Set<string>`.
    if (!isTypeAnyType(receiver) && !receiver.isUnresolved()) return new UnsafeAssignment(receiver, ty);
  }
  if (
    !hasRoomOnTheStack() ||
    !(ty.file.language.isOxlint ? ty.isNonDeferredTypeReference() : isTypeReference(ty)) ||
    !(receiver.file.language.isOxlint ? receiver.isNonDeferredTypeReference() : isTypeReference(receiver))
  )
    return null;
  if (visited.all().some(other => other[0].eq2(ty) && other[1].eq2(receiver))) return null;
  visited.push([ty, receiver]);
  // References to different types are assumed to be safe, since their type arguments don't have to correspond.
  if (!haveSameTarget(ty, receiver)) return null;
  if (senderNode !== null && isNewMapWithoutArguments(senderNode)) return null;
  const receiverTypeArguments = receiver.getTypeArguments();
  const iterator = pinned(ty.getTypeArguments().iter());
  let count = 0;
  for (let arg = iterator.next(); arg !== null; arg = iterator.next()) {
    const i = count++;
    const receiverArg = receiverTypeArguments.get(i);
    if (receiverArg === null) break;
    if (isUnsafeAssignmentWorker(arg, receiverArg, senderNode, visited) !== null) return new UnsafeAssignment(receiver, ty);
  }
  return null;
}

/** `type.target === receiver.target`. TypeScript has one target for all tuple types of the same shape. */
function haveSameTarget(ty: Type, receiver: Type): boolean {
  return ty.hasSameTargetAs(receiver);
}

/** `new Map()`, whose type is `Map<any, any>`. */
function isNewMapWithoutArguments(senderNode: Expr): boolean {
  const kind = senderNode.kind();
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    return call.callee().isIdent("Map") && call.args().isEmpty(Expr) && call.typeArgs().isEmpty(TypeNode);
  }
  return false;
}
