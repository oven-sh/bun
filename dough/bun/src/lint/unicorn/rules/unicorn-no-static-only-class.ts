"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { type Class, KeyKindTag, Member, Modifier } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { unicornConcat } from "../unicorn.ts";
import {
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  MemberKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `class` declarations that exclusively contain `static` members. */
export class NoStaticOnlyClass implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-static-only-class", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): NoStaticOnlyClass {
    return new NoStaticOnlyClass();
  }

  onClass(class_: Class, cx: Pinned<Cx<NoStaticOnlyClass>>): void {
    if (
      class_.extends() !== null ||
      class_.members().isEmpty(Member) ||
      !class_.members().every(Member, member => !!isPlainStaticMember(member))
    )
      return;
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    if (found !== null) return;
    cx.report(class_.estreeSpan(), NO_STATIC_ONLY_CLASS)
      .fixDangerously(fixer => fix(class_, fixer))
      .drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_STATIC_ONLY_CLASS: Message = Message.new("", "Use an object instead of a `class` with only `static` members.");

/** A method or property that's `static` and has no other modifier that an object member can't have. */
function isPlainStaticMember(member: Member): boolean {
  const flags = member.flags();
  const kind = member.kind();
  let isAllowed: boolean;
  switch (kind) {
    case MemberKind.Method:
    case MemberKind.Getter:
    case MemberKind.Setter:
    case MemberKind.Constructor:
      isAllowed = true;
      break;
    case MemberKind.Property:
      isAllowed = (flags & (FLAGS_ACCESSOR | FLAGS_READONLY | FLAGS_AMBIENT)) === 0;
      break;
    default:
      isAllowed = false;
  }
  return (
    isAllowed &&
    (flags & FLAGS_STATIC) !== 0 &&
    (flags & (FLAGS_PUBLIC | FLAGS_PROTECTED | FLAGS_PRIVATE)) === 0 &&
    member.key()?.isPrivate() !== true
  );
}

function fix(class_: Class, fixer: File): Pinned<Vec<Pinned<Fix>>> | null {
  const isExpression = class_.owner().kind === NodeKind.Expr;
  const owner = class_.owner();
  const isDefaultExport = owner.kind === NodeKind.Stmt && owner.value.isDefaultExport();
  const found = class_.members().some(Member, member => member.ty() !== null);
  if (
    found ||
    (class_.flags() & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0 ||
    ((isExpression || isDefaultExport) && class_.getName() !== null) ||
    !class_.implements().isEmpty(TypeNode)
  )
    return null;
  const ruleFixes = pinned(roomy<Pinned<Fix>>(class_.members().getLen(Member) + 1));
  let members = class_.members().collect(Member).all();
  for (;;) {
    const left = members;
    if (left.length > 0) members = subarray(left, 1);
    if (left.length === 0) break;
    const member = left[0];
    const key = member.key();
    const keyword = member.constructorKeyword();
    let replacement: Pinned<Buf>;
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Computed) {
        const e = kind.value;
        replacement = unicornConcat([letters("["), slice(fixer, e.outerSpan()), letters("]")]);
      } else if (key.isComputed()) {
        replacement = unicornConcat([letters("["), slice(fixer, key.innerSpan(fixer)), letters("]")]);
      } else {
        const name = key.getName();
        if (name === null) return null;
        replacement = Buf.of(name.bytes());
      }
    } else {
      if (key !== null) unreachable();
      if (keyword === null) return null;
      replacement = Buf.of(keyword.bytes());
    }
    const value = member.func();
    if (value !== null) {
      // `static a() {};`
      const nextStart = members.length > 0 ? members[0].spannedSpan().start : class_.span().end;
      const semicolon = findNextTokenWithin(fixer, Span.after(member.span(), nextStart), letters(";"));
      if (semicolon !== null) ruleFixes.push(pinned(fixerRemove(fixer, Span.new(semicolon, (semicolon + 1) >>> 0))));
      replacement.add(slice(fixer, value.spanFromParams()));
    } else {
      replacement.addShort(0x203an, 2);
      const init = member.init();
      replacement.add(init !== null ? slice(fixer, init.outerSpan()) : letters("undefined"));
    }
    replacement.push(ch(","));
    ruleFixes.push(fixerReplace2<Member, Pinned<Buf>>(fixer, member, replacement));
  }
  const start = class_.estreeSpan().start;
  const id = class_.getName();
  ruleFixes.push(
    id !== null
      ? fixerReplace<Span, Pinned<Buf>>(
          fixer,
          Span.new(start, id.span().end),
          unicornConcat([letters("const "), id.bytes(), letters(" =")]),
        )
      : pinned(fixerRemove(fixer, Span.new(start, (start + 5) >>> 0))),
  );
  return ruleFixes;
}
