"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { nodeAncestors, nodeAsType } from "../../ast/node.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the `any` type. */
export class NoExplicitAny implements Value {
  constructor(
    readonly fixesToUnknown: boolean,
    readonly ignoresRestArgs: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-explicit-any", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Keyword]);
  }

  check(ty: TypeNode, cx: Pinned<Cx<NoExplicitAny>>): void {
    if (!ty.isKeyword(Keyword.Any) || (this.ignoresRestArgs && isDescendantOfRestElementInFunction(ty))) return;
    const parent = ty.parent();
    const report = pinned(cx.report(ty, UNEXPECTED_ANY).hint("Use unknown if the type isn't known."));
    let reportLives = true;
    try {
      // oxlint has no suggestions, and doesn't know `PropertyKey`.
      if (cx.base.file.language.isOxlint) {
        if (this.fixesToUnknown) {
          const unknown_ = isRestElementInFunction(parent) ? "unknown[]" : "unknown";
          reportLives = false;
          report.fix(fixer => pinned(fixerReplace2(fixer, ty, unknown_))).drop();
        }
        return;
      }
      if (parent.kind === NodeKind.Type) {
        const keyof = parent.value;
        if (keyof.tag() === TypeTag.Keyof) {
          reportLives = false;
          const report2 = pinned(
            report.suggestBehaviorChange(SUGGEST_PROPERTY_KEY, [], fixer => pinned(fixerReplace2(fixer, keyof, "PropertyKey"))),
          );
          let report2Lives = true;
          try {
            if (this.fixesToUnknown) {
              report2Lives = false;
              report2.fix(fixer => pinned(fixerReplace2(fixer, keyof, "PropertyKey"))).drop();
            }
            return;
          } finally {
            if (report2Lives) report2.drop();
          }
        }
      }
      const unknown_ = isRestElementInFunction(parent) ? "unknown[]" : "unknown";
      reportLives = false;
      const report2 = pinned(
        report
          .suggestBehaviorChange(SUGGEST_UNKNOWN, [], fixer => pinned(fixerReplace2(fixer, ty, unknown_)))
          .suggestBehaviorChange(SUGGEST_NEVER, [], fixer => pinned(fixerReplace2(fixer, ty, "never"))),
      );
      let report2Lives = true;
      try {
        if (this.fixesToUnknown) {
          report2Lives = false;
          report2.fix(fixer => pinned(fixerReplace2(fixer, ty, unknown_))).drop();
          return;
        }
        return;
      } finally {
        if (report2Lives) report2.drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }

  static new(options: Lasting<Json[]>): NoExplicitAny {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoExplicitAny(objectBoolOr(options2, "fixToUnknown", false), objectBoolOr(options2, "ignoreRestArgs", false));
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoExplicitAny>>): void {
    this.check(ty, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const SUGGEST_NEVER: Message = Message.new(
  "suggestNever",
  "Use `never` instead, this is useful when instantiating generic type parameters that you don't need to know the type of.",
);

const SUGGEST_PROPERTY_KEY: Message = Message.new(
  "suggestPropertyKey",
  "Use `PropertyKey` instead, this is more explicit than `keyof any`.",
);

const SUGGEST_UNKNOWN: Message = Message.new(
  "suggestUnknown",
  "Use `unknown` instead, this will force you to explicitly, and safely assert the type is correct.",
);

const UNEXPECTED_ANY: Message = Message.new("unexpectedAny", "Unexpected any. Specify a different type.");

/** typescript-eslint's `isNodeRestElementInFunction`, applied to the node that has the type annotation. */
function isRestElementInFunction(node: Node): boolean {
  if (node.kind === NodeKind.Param) {
    const param = node.value;
    if (param.isRest() && !param.isParameterProperty()) return true;
  }
  return false;
}

/**
 * Returns `ty`'s parent in ESTree if that's a type, so not a `TSTypeParameterInstantiation`, a `TSTypeAnnotation`, a
 * `TSNamedTupleMember`, a `TSOptionalType` or a `TSRestType`.
 */
function parentType(ty: TypeNode): TypeNode | null {
  const parent = ty.parent();
  switch (parent.kind) {
    case NodeKind.Type: {
      const parent2 = parent.value;
      switch (parent2.tag()) {
        case TypeTag.Ref:
        case TypeTag.Heritage:
        case TypeTag.Typeof:
        case TypeTag.Import:
        case TypeTag.Predicate:
          return null;
        default:
          return parent2;
      }
      break;
    }
    case NodeKind.TupleElem: {
      const element = parent.value;
      if (element.getName() === null && !element.isOptional() && !element.isRest()) return nodeAsType(element.parent());
      return null;
    }
    case NodeKind.TypeParam: {
      const param = parent.value;
      // In ESTree the constraint of `K in C` is a child of the `TSMappedType`.
      const typeNode = nodeAsType(param.parent());
      return typeNode !== null && typeNode.tag() === TypeTag.Mapped ? typeNode : null;
    }
    default:
      return null;
  }
}

/**
 * typescript-eslint's `isNodeDescendantOfRestElementInFunction`. For oxlint it can be anywhere in a rest parameter's
 * type.
 */
function isDescendantOfRestElementInFunction(any_: TypeNode): boolean {
  if (any_.file.language.isOxlint) {
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Type, value: any_ }));
    let found: boolean = false;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.kind === NodeKind.Param && it.value.isRest()) {
        found = true;
        break;
      }
    }
    return found;
  }
  const parent2 = any_.parent();
  if (parent2.kind === NodeKind.Type) {
    const reference = parent2.value;
    const kind = reference.kind();
    if (kind.kind === TypeKindTag.Ref) {
      const name = kind.name;
      return (name.is("Array") || name.is("ReadonlyArray")) && isRestElementInFunction(reference.parent());
    }
  }
  const parent = parentType(any_);
  if (parent === null) return false;
  const owner = parent.parent();
  if (owner.kind === NodeKind.Type) {
    const operator = owner.value;
    if (operator.tag() === TypeTag.Readonly) return isRestElementInFunction(operator.parent());
  }
  return isRestElementInFunction(owner);
}
