"use on demand";
"use among threads";
import { NodeKind } from "../../../ahead.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { MODULE_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevents the assignment or declaration of variables named `module` in Next.js applications. */
export class NoAssignModuleVariable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-assign-module-variable", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(given: Lasting<Json[]>): NoAssignModuleVariable {
    return new NoAssignModuleVariable();
  }

  start(file: File): true | null {
    return mentionsBit(file, MODULE_BIT) || null;
  }

  onVarDecl(declarator: VarDecl, cx: Pinned<Cx<NoAssignModuleVariable>>): void {
    const id = declarator.pat();
    if (id.asIdent()?.is("module") === true) {
      const parent = declarator.parent();
      if (!(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Try)) cx.report(id, NO_ASSIGN_MODULE_VARIABLE).drop();
    }
  }
}

const NO_ASSIGN_MODULE_VARIABLE: Message = Message.new("", "Do not assign to the variable `module`.");
