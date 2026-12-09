"use on demand";
"use among threads";
import type { Member } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { noUselessConstructorCheck } from "../../eslint/rules/no-useless-constructor.ts";
import { Kind, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary constructors. */
export class NoUselessConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-useless-constructor", Kind.Problem)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT)
      .withExtendsBaseRule("no-useless-constructor");
  }

  static get ON(): Pinned<On> {
    return On.new().getMembers();
  }

  static new(given: Lasting<Json[]>): NoUselessConstructor {
    return new NoUselessConstructor();
  }

  onMember(member: Member, cx: Pinned<Cx<NoUselessConstructor>>): void {
    "use inline";
    noUselessConstructorCheck(member, cx);
  }

  start(given: File): true | null {
    return true;
  }
}
