"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { TypePredicate } from "../signature.ts";
import type { Type } from "../ty.ts";
import { TypePredicateKind } from "../../../sema/check/services/vocabulary.ts";

/**
 * Returns the argument of the call `node` that the callee's type predicate refers to, along with the predicate.
 * Arguments after a spread are ignored, since their positions are unknown.
 *
 * `wrapsAround`: upstream gives a predicate about a name that isn't a parameter the index -1.
 * `checkableArguments.at(-1)` turns that into the last argument, `checkableArguments[-1]` into none.
 */
function findAssertedArgument(node: Expr, wrapsAround: boolean): [Expr, TypePredicate] | null {
  const call = node.asCall();
  if (call === null) return null;
  const arguments_ = call.args();
  let found: usize | null = null;
  let count = 0;
  for (const argument of arguments_.each(Expr)) {
    if (argument.kind().kind === ExprKindTag.Spread) {
      found = count;
      break;
    }
    count++;
  }
  const checkableArguments = found ?? arguments_.getLen(Expr);
  if (checkableArguments === 0) return null;
  const resolvedSignature = node.resolvedSignature();
  if (resolvedSignature === null) return null;
  const typePredicate = resolvedSignature.getTypePredicate();
  if (typePredicate === null) return null;
  const kind = typePredicate.data.kind;
  const isIdentifierPredicate = kind === TypePredicateKind.Identifier || kind === TypePredicateKind.AssertsIdentifier;
  const typePredicateParameterIndex = typePredicate.parameterIndex();
  let parameterIndex: usize;
  if (typePredicateParameterIndex !== null) parameterIndex = typePredicateParameterIndex;
  else if (typePredicateParameterIndex === null && wrapsAround && isIdentifierPredicate) parameterIndex = checkableArguments - 1;
  else return null;
  const argument = arguments_.get(parameterIndex, Expr);
  if (!(argument !== null && parameterIndex < checkableArguments)) return null;
  return [argument, typePredicate];
}

/**
 * `findTruthinessAssertedArgument(services, node)`: if the call `node` calls a function that `asserts x`, returns the
 * argument passed as `x`.
 */
export function findTruthinessAssertedArgument(node: Expr): Expr | null {
  const assertedArgument = findAssertedArgument(node, true);
  if (assertedArgument === null) return null;
  const [argument, typePredicate] = assertedArgument;
  const assertsTruthiness = typePredicate.data.kind === TypePredicateKind.AssertsIdentifier && typePredicate.ty() === null;
  return assertsTruthiness ? argument : null;
}

/** The result of `findTypeGuardAssertedArgument`. */
export class TypeGuardAssertedArgument implements Value {
  constructor(
    readonly argument: Expr,
    /** `asserts x is T`, as opposed to `x is T`. */
    readonly asserts: boolean,
    /** Upstream's `type`: the `T`. */
    readonly ty: Type,
  ) {}
}

/**
 * `findTypeGuardAssertedArgument(services, node)`: if the call `node` calls a function whose return type is `x is T`
 * or `asserts x is T`, returns the argument passed as `x`.
 */
export function findTypeGuardAssertedArgument(node: Expr): TypeGuardAssertedArgument | null {
  const assertedArgument = findAssertedArgument(node, false);
  if (assertedArgument === null) return null;
  const [argument, typePredicate] = assertedArgument;
  const kind = typePredicate.data.kind;
  let asserts: boolean;
  switch (kind) {
    case TypePredicateKind.AssertsIdentifier:
      asserts = true;
      break;
    case TypePredicateKind.Identifier:
      asserts = false;
      break;
    default:
      return null;
  }
  const ty = typePredicate.ty();
  if (ty === null) return null;
  return new TypeGuardAssertedArgument(argument, asserts, ty);
}
