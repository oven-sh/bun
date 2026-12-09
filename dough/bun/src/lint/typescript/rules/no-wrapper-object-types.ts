"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import type { Name } from "../../ast/name.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { isReferenceToGlobalFunction } from "../../index.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Scope, nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

const BIG_INT_OR_BOOLEAN_ETC_BITS: Lasting<u32[]> = bitsOfNames(["BigInt", "Boolean", "Number", "Object", "String", "Symbol"]);

/** Disallow using confusing built-in primitive class wrappers. */
export class NoWrapperObjectTypes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-wrapper-object-types", Kind.Problem).withFixable(Fixable.Code).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): NoWrapperObjectTypes {
    return new NoWrapperObjectTypes();
  }

  start(file: File): Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>> | null {
    if (!BIG_INT_OR_BOOLEAN_ETC_BITS.some(x => mentionsBit(file, x))) return null;
    return HashMap.default2(OfSemanticScopeAndNameName);
  }

  onTy(
    ty: TypeNode,
    cx: Pinned<Cx<NoWrapperObjectTypes, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>>,
  ): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name.asIdent();
    if (name === null) return;
    const bytes = name.bytes();
    let preferred: string;
    if (isText(bytes, "BigInt")) preferred = "bigint";
    else if (isText(bytes, "Boolean")) preferred = "boolean";
    else if (isText(bytes, "Number")) preferred = "number";
    else if (isText(bytes, "Object")) preferred = "object";
    else if (isText(bytes, "String")) preferred = "string";
    else if (isText(bytes, "Symbol")) preferred = "symbol";
    else return;
    const preferred2 = preferred;
    if (!isReferenceToGlobal(name.name, ty, cx.state)) return;
    // `Object` accepts a primitive and `object` doesn't, so `const a: object = 1` is an error.
    const gone = pinned(
      cx
        .report(name, BANNED_CLASS_TYPE)
        .data("preferred", preferred2)
        .data("typeName", name)
        .fixWhereSafe(
          () => preferred2 !== "object",
          fixer => (!isHeritage(ty) ? pinned(fixerReplace2(fixer, name, preferred2)) : null),
        ),
    );
    gone.drop();
  }
}

const BANNED_CLASS_TYPE: Message = Message.new(
  "bannedClassType",
  "Prefer using the primitive `{{preferred}}` as a type name, rather than the upper-cased `{{typeName}}`.",
);

/** `isReferenceToGlobalFunction`, cached because it scans all of the scope's references. */
export function isReferenceToGlobal(
  name: Name,
  ty: TypeNode,
  known: Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>,
): boolean {
  return known.getOrInsertWith([nodeScope({ kind: NodeKind.Type, value: ty }), name], () => isReferenceToGlobalFunction(name, ty));
}

/** True if it's in a class's `implements` or an interface's `extends` list, where a primitive isn't allowed. */
function isHeritage(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    // Only the type arguments of the `extends` clause come before the `implements` list.
    const implements2 = class_.implements().first(TypeNode);
    return implements2 !== null && implements2.span().start <= ty.span().start;
  }
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    return statement.tag() === StmtTag.Interface;
  }
  return false;
}
