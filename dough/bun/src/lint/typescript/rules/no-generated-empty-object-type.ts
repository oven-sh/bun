"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { typesGetNumberType, typesGetStringType } from "../../types/index.ts";
import { isObjectFlagSet, isObjectType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { query } from "../../../model/lint/ast.ts";
import { OBJECT_FLAGS_CLASS, OBJECT_FLAGS_INTERFACE } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow type operations that resolve to the "empty object" type. */
export class NoGeneratedEmptyObjectType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-generated-empty-object-type", Kind.Problem).withPresets(PRESETS_STRICT_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Intersection, TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): NoGeneratedEmptyObjectType {
    return new NoGeneratedEmptyObjectType();
  }

  onTy(node: TypeNode, cx: Pinned<Cx<NoGeneratedEmptyObjectType>>): void {
    const tag = node.tag();
    if (tag === TypeTag.Intersection) {
      checkNode(node, cx);
      return;
    }
    if (tag === TypeTag.Ref) {
      const kind = node.kind();
      if (kind.kind !== TypeKindTag.Ref) return;
      const { name, args } = kind;
      // tsgolint also checks the empty list in `Box<>`. There is one if the reference ends after its name.
      const hasEmptyTypeArguments = node.file.language.isOxlint && isSomeAnd(name.last(), ident => ident.span().end < node.span().end);
      if (args.isEmpty(TypeNode) && !hasEmptyTypeArguments) return;
      const parent = node.parent();
      let isChecked: boolean;
      switch (parent.kind) {
        case NodeKind.Type: {
          const parent2 = parent.value;
          isChecked = parent2.tag() !== TypeTag.Intersection;
          break;
        }
        case NodeKind.Class: {
          const class_ = parent.value;
          // A class's `implements` and an interface's `extends` entries aren't `TSTypeReference`s.
          isChecked = !class_.implements().some(TypeNode, implement => implement.eq(node));
          break;
        }
        case NodeKind.Stmt: {
          const parent2 = parent.value;
          isChecked = parent2.tag() !== StmtTag.Interface;
          break;
        }
        default:
          isChecked = true;
      }
      if (isChecked) checkNode(node, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_GENERATED_EMPTY_OBJECT_TYPE: Message = Message.new(
  "noGeneratedEmptyObjectType",
  "This type resolves to `{}`, the empty object type. This was likely not intentional.",
);

function isEmptyObjectType(ty: Type): boolean {
  const checker = ty.file;
  // A type that's still waiting for type arguments, such as `Record<T, unknown>` in a generic declaration, has no
  // members yet either. Every primitive is assignable to `{}`. A mapped type with unresolved keys, such as
  // `{ [K in Keys<T>]: K }`, accepts `number` but not `string`.
  let holds: boolean =
    isObjectType(ty) && !isObjectFlagSet(ty, OBJECT_FLAGS_CLASS | OBJECT_FLAGS_INTERFACE) && ty.getProperties().isEmpty();
  if (holds) {
    const file = ty.file;
    const infos = query(file, q => q.indexInfosOfType(ty.id));
    const tyFile = ty.file;
    const infos2 = query(tyFile, q => q.indexInfosOfType(ty.id));
    holds = infos2.length === 0;
  }
  return (
    holds &&
    ty.getCallSignatures().isEmpty() &&
    ty.getConstructSignatures().isEmpty() &&
    typesGetNumberType(checker).isAssignableTo(ty) &&
    typesGetStringType(checker).isAssignableTo(ty)
  );
}

function containsEmptyObjectType(ty: Type): boolean {
  if (isEmptyObjectType(ty)) return true;
  if (!ty.isUnion()) return false;
  const iterator = pinned(ty.types().iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isEmptyObjectType(next)) {
      found = true;
      break;
    }
  }
  return found;
}

function checkNode(node: TypeNode, cx: Pinned<Cx<NoGeneratedEmptyObjectType>>): void {
  if (containsEmptyObjectType(node.ty())) cx.report(node, NO_GENERATED_EMPTY_OBJECT_TYPE).drop();
}
