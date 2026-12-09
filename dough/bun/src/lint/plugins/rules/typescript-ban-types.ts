"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText, lower } from "../../../../rust/bytes.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Member } from "../../ast/decl.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const STRING_OR_BOOLEAN_ETC_BITS: Lasting<u32[]> = bitsOfNames(["String", "Boolean", "Number", "Symbol", "BigInt", "Object", "Function"]);

/** Disallow certain types. */
export class BanTypes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.TypeScript, "ban-types", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Object, TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): BanTypes {
    return new BanTypes();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withTypes([TypeTag.Object]));
    if (!STRING_OR_BOOLEAN_ETC_BITS.some(x => mentionsBit(file, x))) return on.copy();
    return on.withTypes([TypeTag.Ref]);
  }

  start(file: File): true | null {
    "use inline";
    if (file.isJs) return null;
    return true;
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<BanTypes>>): void {
    const tag = ty.tag();
    if (tag === TypeTag.Object) {
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Object && kind.value.isEmpty(Member)) {
        cx.report(ty, TYPE_LITERAL).drop();
        return;
      }
      return;
    }
    if (tag === TypeTag.Ref) this.reference(ty, cx);
  }

  reference(ty: TypeNode, cx: Pinned<Cx<BanTypes>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const name2 = name.first();
    if (!(name2 !== null && name.len() === 1)) return;
    const bytes = name2.bytes();
    let message: Message;
    if (
      isText(bytes, "String") ||
      isText(bytes, "Boolean") ||
      isText(bytes, "Number") ||
      isText(bytes, "Symbol") ||
      isText(bytes, "BigInt")
    ) {
      message = TYPE;
    } else if (isText(bytes, "Object")) {
      message = OBJECT;
    } else if (isText(bytes, "Function")) {
      message = FUNCTION;
    } else {
      return;
    }
    // What a class implements or an interface extends isn't a type reference.
    const parent = ty.parent();
    let isHeritage: boolean;
    if (parent.kind === NodeKind.Class) {
      const class_ = parent.value;
      isHeritage = class_.implements().some(TypeNode, implement => implement.eq(ty));
    } else if (parent.kind === NodeKind.Stmt) {
      const stmt = parent.value;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Interface && kind.value.extends().some(TypeNode, extend => extend.eq(ty))) isHeritage = true;
      else isHeritage = false;
    } else {
      isHeritage = false;
    }
    if (!isHeritage) {
      cx.report(ty, message).data("banned_type", name2).data<Pinned<Buf>>("suggested_type", mappedBytes(name2.bytes(), lower)).drop();
    }
  }
}

const TYPE: Message = Message.new("", 'Do not use "{{banned_type}}" as a type. Use "{{suggested_type}}" instead');
const TYPE_LITERAL: Message = Message.new("", "Prefer explicitly define the object shape");
const FUNCTION: Message = Message.new("", "Don't use `Function` as a type");
const OBJECT: Message = Message.new("", '\'The `Object` type actually means "any non-nullish value"');
