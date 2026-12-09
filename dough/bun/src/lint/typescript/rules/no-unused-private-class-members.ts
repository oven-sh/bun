"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { analyzeClassMemberUsage } from "../../utils/ts-scope/class-scope-analyzer.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused private class members. */
export class NoUnusedPrivateClassMembers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unused-private-class-members", Kind.Problem)
      .withExtendsBaseRule("no-unused-private-class-members")
      .reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoUnusedPrivateClassMembers {
    return new NoUnusedPrivateClassMembers();
  }

  start(file: File): true | null {
    return file.hasClasses() ? true : null;
  }

  finish(cx: Pinned<Cx<NoUnusedPrivateClassMembers>>): void {
    const usage = pinned(analyzeClassMemberUsage(cx.base.file, member => member.isPrivate() || member.name.isPrivate));
    for (const member of usage.getMembers()) {
      if (member.isUsed()) continue;
      const report = pinned(cx.report(member.name.nameSpan, UNUSED_PRIVATE_CLASS_MEMBER));
      const codeName = member.name.codeName;
      const cow: Cow<Bytes, Pinned<Buf>> = codeName.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: codeName.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(codeName.value.bytes())) };
      report.data<Cow<Bytes, Pinned<Buf>>>("classMemberName", cow).drop();
    }
  }
}

const UNUSED_PRIVATE_CLASS_MEMBER: Message = Message.new(
  "unusedPrivateClassMember",
  "Private class member '{{classMemberName}}' is defined but never used.",
);
