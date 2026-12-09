"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { query } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { TsNode } from "../node.ts";
import type { SymbolList } from "../symbol.ts";
import type { Type, TypeList } from "../ty.ts";
import { isRestParameterDeclaration } from "./misc.ts";

const enum RestTypeKindTag {
  /** The array's element type, or the parameter's type if it isn't an array. */
  ArrayOrOther,
  Tuple,
}
type RestTypeKind =
  | { readonly kind: RestTypeKindTag.ArrayOrOther; readonly value: Type }
  | { readonly kind: RestTypeKindTag.Tuple; readonly value: TypeList };

class RestType implements Value {
  constructor(
    readonly index: usize,
    readonly kind: RestTypeKind,
  ) {}
}

/** `FunctionSignature`: the parameter types of the function a call resolves to, handed out one per argument. */
export class FunctionSignature implements Value {
  constructor(
    public hasConsumedArguments: boolean,
    public parameterTypeIndex: usize,
    readonly paramTypes: Inline<Pinned<Vec<Type>>>,
    readonly restType: RestType | null,
  ) {}

  /**
   * `FunctionSignature.create(checker, tsNode)`, for a call, a `new` or a tagged template. If the call doesn't
   * resolve to a signature, there are no parameters.
   */
  static create(tsNode: Expr): FunctionSignature {
    return FunctionSignature.withRestType(tsNode, restTypeOfBaseConstraint);
  }

  /**
   * tsgolint's `newFunctionSignature(typeChecker, node)` from `no_unsafe_argument.go`. The rest type comes from its
   * `getRestType()`.
   */
  static newFunctionSignature(tsNode: Expr): FunctionSignature {
    return FunctionSignature.withRestType(tsNode, getRestType);
  }

  static withRestType(tsNode: Expr, restTypeKind: (a: Type) => RestTypeKind): FunctionSignature {
    const tsNode2 = tsNode.toTsNode();
    const paramTypes = pinned(new Vec<Type>(64));
    let restType: RestType | null = null;
    const resolvedSignature = tsNode2.getResolvedSignature();
    const parameters = resolvedSignature !== null ? resolvedSignature.getParameters() : null;
    const all: Lasting<SymbolList[]> = parameters !== null ? [parameters] : [];
    let count = 0;
    outer: for (const part of all) {
      const iterator = pinned(part.intoIter());
      for (;;) {
        const param = iterator.next();
        if (param === null) break;
        const i = count++;
        const ty = param.getTypeAtLocationTsNode(tsNode2);
        const file = param.file;
        const declarations = query(file, q => q.declarations(param.id));
        const paramFile = param.file;
        const declarations2 = query(paramFile, q => q.declarations(param.id));
        if (0 < declarations2.length && isRestParameterDeclaration(TsNode.of(paramFile, declarations2[0]))) {
          const kind = restTypeKind(ty);
          restType = new RestType(i, kind);
          break outer;
        }
        paramTypes.push(ty);
      }
    }
    return new FunctionSignature(/* hasConsumedArguments */ false, /* parameterTypeIndex */ 0, paramTypes.moved(), restType);
  }

  /** `consumeRemainingArguments()`: after a spread argument, the number of arguments is unknown. */
  consumeRemainingArguments(this: Pinned<FunctionSignature>): void {
    this.hasConsumedArguments = true;
  }

  /**
   * `getNextParameterType()`: the type of the parameter the next argument is passed to. `null` if there are more
   * arguments than parameters.
   */
  getNextParameterType(this: Pinned<FunctionSignature>): Type | null {
    const index = this.parameterTypeIndex;
    this.parameterTypeIndex++;
    if (index < this.paramTypes.length && !this.hasConsumedArguments)
      return index < this.paramTypes.length ? this.paramTypes.room[index] : null;
    const restType = this.restType;
    if (restType === null) return null;
    const kind = restType.kind;
    if (kind.kind === RestTypeKindTag.Tuple) {
      const typeArguments = kind.value;
      const typeIndex = Math.max(index - restType.index, 0);
      if (this.hasConsumedArguments || typeIndex >= typeArguments.len()) return typeArguments.last();
      return typeArguments.get(typeIndex);
    }
    return kind.value;
  }
}

/** typescript-eslint's version: takes the base constraint, then a tuple's elements or else the number index type. */
function restTypeOfBaseConstraint(ty: Type): RestTypeKind {
  const constrainedType = ty.getBaseConstraintOfType() ?? ty;
  if (constrainedType.isTupleType()) return { kind: RestTypeKindTag.Tuple, value: constrainedType.getTypeArguments() };
  return { kind: RestTypeKindTag.ArrayOrOther, value: constrainedType.getNumberIndexType() ?? constrainedType };
}

/**
 * tsgolint's `getRestType()`: only unpacks an array or a tuple, and ignores constraints. A type parameter, a union and
 * an interface that extends `Array` are returned unchanged.
 */
function getRestType(ty: Type): RestTypeKind {
  if (ty.isArrayType()) return { kind: RestTypeKindTag.ArrayOrOther, value: ty.getTypeArguments().get(0) ?? ty };
  if (ty.isTupleType()) return { kind: RestTypeKindTag.Tuple, value: ty.getTypeArguments() };
  return { kind: RestTypeKindTag.ArrayOrOther, value: ty };
}
