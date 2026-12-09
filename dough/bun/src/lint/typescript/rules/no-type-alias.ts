"use on demand";
"use among threads";
import { bytesOf, lower } from "../../../../rust/bytes.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { latin1 } from "dough";
import type { List } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { objectStr as lintOptionsObjectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { FnKind, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow type aliases. */
export class NoTypeAlias implements Value {
  constructor(
    readonly allowAliases: Values,
    readonly allowCallbacks: boolean,
    readonly allowConditionalTypes: boolean,
    readonly allowConstructors: boolean,
    readonly allowGenerics: boolean,
    readonly allowLiterals: Values,
    readonly allowMappedTypes: Values,
    readonly allowTupleTypes: Values,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-type-alias", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.TypeAlias]);
  }

  validateTypeAliases(cx: Pinned<Cx<NoTypeAlias>>, ty: TypeWithLabel, isTopLevel: boolean): void {
    const kind = ty.node.kind();
    let allowed: boolean;
    let label: string;
    matched: {
      arm: {
        switch (kind.kind) {
          case TypeKindTag.Fn: {
            const func = kind.value;
            if (func.kind() === FnKind.ConstructorType) {
              allowed = this.allowConstructors;
              label = "Constructors";
              break matched;
            }
            allowed = this.allowCallbacks;
            label = "Callbacks";
            break matched;
          }
          case TypeKindTag.Cond:
            allowed = this.allowConditionalTypes;
            label = "Conditional types";
            break matched;
          case TypeKindTag.Object:
            allowed = isAllowed(this.allowLiterals, isTopLevel, ty.compositionType);
            label = "Literals";
            break matched;
          case TypeKindTag.Mapped:
            allowed = isAllowed(this.allowMappedTypes, isTopLevel, ty.compositionType);
            label = "Mapped types";
            break matched;
          case TypeKindTag.Tuple:
            allowed = isAllowed(this.allowTupleTypes, isTopLevel, ty.compositionType);
            label = "Tuple Types";
            break matched;
          case TypeKindTag.Keyof: {
            const operand = kind.value;
            if (isTuple(operand)) {
              allowed = isAllowed(this.allowTupleTypes, isTopLevel, ty.compositionType);
              label = "Tuple Types";
              break matched;
            }
            break arm;
          }
          case TypeKindTag.Readonly: {
            const operand = kind.value;
            if (isTuple(operand)) {
              allowed = isAllowed(this.allowTupleTypes, isTopLevel, ty.compositionType);
              label = "Tuple Types";
              break matched;
            }
            const operand2 = kind.value;
            if (isAliasType(operand2)) {
              allowed = isAllowed(this.allowAliases, isTopLevel, ty.compositionType);
              label = "Aliases";
              break matched;
            }
            break;
          }
          case TypeKindTag.Ref:
            if (!kind.args.isEmpty(TypeNode)) {
              allowed = this.allowGenerics;
              label = "Generics";
              break matched;
            }
            break;
          case TypeKindTag.Keyword:
            if (kind.value === Keyword.This) {
              allowed = false;
              label = "Unhandled";
              break matched;
            }
            break arm;
        }
        if (isAliasType(ty.node)) {
          allowed = isAllowed(this.allowAliases, isTopLevel, ty.compositionType);
          label = "Aliases";
          break matched;
        }
        allowed = false;
        label = "Unhandled";
        break matched;
      }
      allowed = isAllowed(this.allowAliases, isTopLevel, ty.compositionType);
      label = "Aliases";
    }
    if (!allowed) reportError(cx, ty, isTopLevel, label);
  }

  static new(options: Lasting<Json[]>): NoTypeAlias {
    const object = optionsObject(options, 0);
    const key = "allowAliases";
    const objectStr = lintOptionsObjectStr(object, key);
    const allowAliases =
      objectStr !== null && objectStr === "always"
        ? Values.Always
        : objectStr !== null && objectStr === "in-unions"
          ? Values.InUnions
          : objectStr !== null && objectStr === "in-intersections"
            ? Values.InIntersections
            : objectStr !== null && objectStr === "in-unions-and-intersections"
              ? Values.InUnionsAndIntersections
              : Values.Never;
    const allowCallbacks = lintOptionsObjectStr(object, "allowCallbacks") === "always";
    const allowConditionalTypes = lintOptionsObjectStr(object, "allowConditionalTypes") === "always";
    const allowConstructors = lintOptionsObjectStr(object, "allowConstructors") === "always";
    const allowGenerics = lintOptionsObjectStr(object, "allowGenerics") === "always";
    const key2 = "allowLiterals";
    const str2 = lintOptionsObjectStr(object, key2);
    const allowLiterals =
      str2 !== null && str2 === "always"
        ? Values.Always
        : str2 !== null && str2 === "in-unions"
          ? Values.InUnions
          : str2 !== null && str2 === "in-intersections"
            ? Values.InIntersections
            : str2 !== null && str2 === "in-unions-and-intersections"
              ? Values.InUnionsAndIntersections
              : Values.Never;
    const key3 = "allowMappedTypes";
    const str3 = lintOptionsObjectStr(object, key3);
    const allowMappedTypes =
      str3 !== null && str3 === "always"
        ? Values.Always
        : str3 !== null && str3 === "in-unions"
          ? Values.InUnions
          : str3 !== null && str3 === "in-intersections"
            ? Values.InIntersections
            : str3 !== null && str3 === "in-unions-and-intersections"
              ? Values.InUnionsAndIntersections
              : Values.Never;
    const key4 = "allowTupleTypes";
    const str4 = lintOptionsObjectStr(object, key4);
    return new NoTypeAlias(
      allowAliases,
      allowCallbacks,
      allowConditionalTypes,
      allowConstructors,
      allowGenerics,
      allowLiterals,
      allowMappedTypes,
      /* allowTupleTypes */ str4 !== null && str4 === "always"
        ? Values.Always
        : str4 !== null && str4 === "in-unions"
          ? Values.InUnions
          : str4 !== null && str4 === "in-intersections"
            ? Values.InIntersections
            : str4 !== null && str4 === "in-unions-and-intersections"
              ? Values.InUnionsAndIntersections
              : Values.Never,
    );
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoTypeAlias>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.TypeAlias) return;
    const alias = kind.value;
    const types = pinned(new Vec<TypeWithLabel>(160));
    getTypes(alias.ty(), types);
    const isTopLevel = types.length === 1;
    for (const ty of types.all()) this.validateTypeAliases(cx, ty, isTopLevel);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_COMPOSITION_ALIAS: Message = Message.new("noCompositionAlias", "{{typeName}} in {{compositionType}} types are not allowed.");

const NO_TYPE_ALIAS: Message = Message.new("noTypeAlias", "Type {{alias}} are not allowed.");

const enum Values {
  Always,
  Never,
  InUnions,
  InIntersections,
  InUnionsAndIntersections,
}

const enum Composition {
  Union,
  Intersection,
}

class TypeWithLabel implements Value {
  constructor(
    readonly node: TypeNode,
    readonly compositionType: Composition | null,
  ) {}
}

/** Upstream's `aliasTypes.has(node.type)`. */
function isAliasType(ty: TypeNode): boolean {
  switch (ty.kind().kind) {
    case TypeKindTag.Array:
    case TypeKindTag.Import:
    case TypeKindTag.IndexedAccess:
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
    case TypeKindTag.Template:
    case TypeKindTag.Typeof:
    case TypeKindTag.Ref:
      return true;
    default:
      return false;
  }
}

function isTuple(ty: TypeNode): boolean {
  return ty.tag() === TypeTag.Tuple;
}

/** Flattens `node` into the types it's composed of. */
function getTypes(node: TypeNode, types: Pinned<Vec<TypeWithLabel>>): void {
  const stack = pinned(new Vec<TypeWithLabel>(160));
  stack.push(new TypeWithLabel(node, null));
  while (stack.length > 0) {
    const ty = stack.pop();
    const kind = ty.node.kind();
    let parts: List<TypeNode>;
    let composition: Composition;
    if (kind.kind === TypeKindTag.Union) {
      parts = kind.value;
      composition = Composition.Union;
    } else if (kind.kind === TypeKindTag.Intersection) {
      parts = kind.value;
      composition = Composition.Intersection;
    } else {
      types.push(ty);
      continue;
    }
    const first = stack.length;
    for (const part of parts.each(TypeNode)) stack.push(new TypeWithLabel(part, composition));
    reversePart(stack.room, first, stack.length);
  }
}

function reportError(cx: Pinned<Cx<NoTypeAlias>>, ty: TypeWithLabel, isRoot: boolean, label: string): void {
  if (isRoot) {
    cx.report(ty.node, NO_TYPE_ALIAS)
      .data("alias", latin1(mappedBytes(bytesOf(label), lower).bytes()))
      .drop();
    return;
  }
  const report = pinned(cx.report(ty.node, NO_COMPOSITION_ALIAS));
  const compositionType = ty.compositionType;
  report
    .data("compositionType", compositionType !== null && compositionType === Composition.Union ? "union" : "intersection")
    .data("typeName", label)
    .drop();
}

/** True if `allowed` permits a type in that position. */
function isAllowed(allowed: Values, isTopLevel: boolean, compositionType: Composition | null): boolean {
  switch (allowed) {
    case Values.Always:
      return true;
    case Values.Never:
      return false;
    case Values.InUnions:
      return !isTopLevel && compositionType === Composition.Union;
    case Values.InIntersections:
      return !isTopLevel && compositionType === Composition.Intersection;
    default:
      return !isTopLevel && compositionType !== null;
  }
}
