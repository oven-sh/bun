"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { type Func, type Key, KeyKindTag, type Member } from "../../ast/decl.ts";
import type { Ident } from "../../ast/name.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { FLAGS_ABSTRACT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce valid definition of `new` and `constructor`. */
export class NoMisusedNew implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-misused-new", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  static new(given: Lasting<Json[]>): NoMisusedNew {
    return new NoMisusedNew();
  }

  onMember(member: Member, cx: Pinned<Cx<NoMisusedNew>>): void {
    const func = member.func();
    if (func === null) return;
    const kind = member.kind();
    if (kind === MemberKind.ConstructSignature) {
      const parent = member.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Interface) {
          const interface_ = kind.value;
          if (isMatchingParentType(interface_.getName(), func)) {
            // oxlint points at the `new`.
            const span = member.span();
            const { start, end } = span;
            const end2 = cx.base.file.language.isOxlint ? (start + ("new".length >>> 0)) >>> 0 : end;
            cx.report(Span.new(start, end2), ERROR_MESSAGE_INTERFACE).drop();
            return;
          }
        }
      }
      return;
    }
    if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) {
      const key = member.key();
      if (key === null) return;
      if (member.isSignature()) {
        if (isKeyNamed(key, "constructor")) {
          cx.report(reportSpan(member, key, cx), ERROR_MESSAGE_INTERFACE).drop();
          return;
        }
        return;
      }
      if (isKeyNamed(key, "new") && !func.hasBody() && (member.flags() & FLAGS_ABSTRACT) === 0) {
        const parent = member.parent();
        if (parent.kind === NodeKind.Class) {
          const class_ = parent.value;
          if (isMatchingParentType(class_.getName(), func)) cx.report(reportSpan(member, key, cx), ERROR_MESSAGE_CLASS).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ERROR_MESSAGE_CLASS: Message = Message.new("errorMessageClass", "Class cannot have method named `new`.");
const ERROR_MESSAGE_INTERFACE: Message = Message.new("errorMessageInterface", "Interfaces cannot be constructed, only classes.");

/** True if `func`'s return type is a reference to `parent`, the name of the class or interface. */
function isMatchingParentType(parent: Ident | null, func: Func): boolean {
  const ty = func.returnType();
  if (!(parent !== null && ty !== null)) return false;
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Ref && kind.name.asIdent()?.name.eq2(parent.name) === true) return true;
  return false;
}

/** `key.name === name` for an `Identifier`, even in brackets, or a `PrivateIdentifier`. */
function isKeyNamed(key: Key, name: string): boolean {
  const kind = key.kind;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      return kind.value.is(name);
    case KeyKindTag.Private: {
      const rest = stripPrefix(kind.value.bytes(), "#");
      return rest !== null && isText(rest, name);
    }
    case KeyKindTag.Computed:
      return kind.value.isIdent(name);
    default:
      return false;
  }
}

/** oxlint points at the name. */
function reportSpan(member: Member, key: Key, cx: Pinned<Cx<NoMisusedNew>>): Span {
  if (cx.base.file.language.isOxlint) return key.innerSpan(cx.base.file);
  return member.span();
}
