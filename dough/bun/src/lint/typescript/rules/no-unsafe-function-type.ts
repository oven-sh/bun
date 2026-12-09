"use on demand";
"use among threads";
import { OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import type { Name } from "../../ast/name.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Scope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { FUNCTION_BIT } from "../../tables.ts";
import { isReferenceToGlobal } from "./no-wrapper-object-types.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using the unsafe built-in Function type. */
export class NoUnsafeFunctionType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-function-type", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): NoUnsafeFunctionType {
    return new NoUnsafeFunctionType();
  }

  start(file: File): Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>> | null {
    return mentionsBit(file, FUNCTION_BIT)
      ? HashMap.default2<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>(OfSemanticScopeAndNameName)
      : null;
  }

  onTy(
    ty: TypeNode,
    cx: Pinned<Cx<NoUnsafeFunctionType, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>>,
  ): void {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Ref) {
      const name = kind.name.asIdent();
      if (name !== null && name.name.is("Function") && isReferenceToGlobal(name.name, ty, cx.state)) {
        cx.report(name, BANNED_FUNCTION_TYPE).calledWith(ty).drop();
      }
    }
  }
}

const BANNED_FUNCTION_TYPE: Message = Message.new(
  "bannedFunctionType",
  "The `Function` type accepts any function-like value.\nPrefer explicitly defining any function parameters and return type.",
);
