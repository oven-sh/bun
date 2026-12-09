"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Class } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Seen, noDupeClassMembersCheck } from "../../eslint/rules/no-dupe-class-members.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate class members. */
export class NoDupeClassMembers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-dupe-class-members", Kind.Problem).withExtendsBaseRule("no-dupe-class-members").hints();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): NoDupeClassMembers {
    return new NoDupeClassMembers();
  }

  start(given: File): Pinned<Seen> | null {
    return Seen.default();
  }

  onClass(class_: Class, cx: Pinned<Cx<NoDupeClassMembers, Pinned<Seen>>>): void {
    const seen = pinned(cx.state.moved());
    cx.state.become(Seen.default());
    // In oxlint this is ESLint's rule, so it treats computed names the way ESLint does.
    noDupeClassMembersCheck(class_, !cx.base.file.language.isOxlint, seen, cx);
    cx.state.become(seen);
  }
}
